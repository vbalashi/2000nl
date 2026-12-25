BEGIN;

-- Publication is opt-in per collection AND per card. Guest training and the
-- library expose the approved text. Media uses a separate service-only read.
CREATE TABLE private.guest_collections (
  slug text PRIMARY KEY CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  collection_id uuid UNIQUE NOT NULL REFERENCES public.word_lists ON DELETE CASCADE,
  level text NOT NULL,
  approved_count integer NOT NULL CHECK (approved_count > 0)
);
-- The public route is independent of the current internal list slug.
-- Keep old public names here if the publication itself is renamed.
CREATE TABLE private.guest_collection_aliases (
  slug text PRIMARY KEY CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  collection_id uuid NOT NULL REFERENCES private.guest_collections(collection_id) ON DELETE CASCADE
);
CREATE FUNCTION private.guest_canonical_slug(requested text)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  -- Fail closed on an ambiguous publication.
  SELECT min(slug) FROM private.guest_collections
  WHERE slug=requested OR collection_id=(
    SELECT collection_id FROM private.guest_collection_aliases WHERE slug=requested)
  HAVING count(*)=1
$$;
REVOKE ALL ON FUNCTION private.guest_canonical_slug(text) FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE private.guest_cards (
  id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
  collection_id uuid NOT NULL REFERENCES private.guest_collections(collection_id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position > 0),
  entry_id uuid NOT NULL REFERENCES public.word_entries ON DELETE CASCADE,
  word text NOT NULL,
  definition text NOT NULL,
  example text,
  PRIMARY KEY (collection_id,position),
  UNIQUE (collection_id,entry_id)
);
CREATE TABLE private.guest_sessions (
  digest text PRIMARY KEY,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
  opened_at timestamptz NOT NULL DEFAULT now(),
  metered_by uuid REFERENCES auth.users ON DELETE CASCADE,
  claimed_by uuid REFERENCES auth.users ON DELETE CASCADE,
  saved integer,
  successor_digest text CHECK (successor_digest ~ '^[0-9a-f]{64}$'),
  carryover_study_day date,
  carryover_exercises integer NOT NULL DEFAULT 0 CHECK (carryover_exercises>=0),
  carryover_games integer NOT NULL DEFAULT 0 CHECK (carryover_games>=0)
);
CREATE INDEX guest_expiry ON private.guest_sessions(expires_at);
CREATE TABLE private.guest_reviews (
  digest text REFERENCES private.guest_sessions ON DELETE CASCADE,
  step integer CHECK (step > 0),
  card_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  rating integer NOT NULL CHECK (rating BETWEEN 0 AND 4),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (digest,step),
  UNIQUE (digest,entry_id)
);
-- Only the once-per-account marker outlives the trial.
CREATE TABLE private.guest_claims (
  user_id uuid PRIMARY KEY REFERENCES auth.users ON DELETE CASCADE
);
ALTER TABLE private.guest_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.guest_collection_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.guest_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.guest_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.guest_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.guest_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.guest_collection_aliases,private.guest_collections,private.guest_cards,private.guest_sessions,
  private.guest_reviews,private.guest_claims FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;

-- Purge even during a prolonged guest shutdown. Reviews cascade on expiry.
SELECT cron.schedule('guest-trial-retention','*/5 * * * *',$job$
  DELETE FROM private.guest_sessions WHERE digest IN
    (SELECT digest FROM private.guest_sessions WHERE expires_at<=now()
      ORDER BY expires_at LIMIT 20000 FOR UPDATE SKIP LOCKED);
$job$);

CREATE VIEW private.guest_active_cards AS
SELECT c.*,g.slug,l.name,l.language_code,g.level,g.approved_count
FROM private.guest_collections g
JOIN public.word_lists l ON l.id=g.collection_id
JOIN private.guest_cards c ON c.collection_id=l.id
JOIN public.word_list_items i ON i.list_id=l.id AND i.word_id=c.entry_id
JOIN private.active_word_entries w ON w.id=c.entry_id AND w.management_kind='source'
 AND w.language_code=l.language_code AND w.headword=c.word
JOIN public.dictionaries d ON d.id=w.dictionary_id AND d.kind='curated'
 AND d.visibility IN ('system','public') AND d.owner_user_id IS NULL
 AND d.publication_state='general' AND d.minimum_subscription_tier='free'
WHERE NOT private.dictionary_entry_reference_only_v1(w.management_kind,w.raw)
 AND NOT EXISTS (SELECT FROM public.user_word_lists u WHERE u.id=l.id)
 AND NOT EXISTS (SELECT FROM private.curated_collection_catalog_groups a WHERE a.collection_id=l.id);
REVOKE ALL ON private.guest_active_cards FROM PUBLIC,anon,authenticated,service_role;

-- Resolve only the inputs needed by the server's prepared audio reader and
-- translation freshness checks. Never return this internal projection to guests.
CREATE FUNCTION public.guest_collection_media(p_slug text,p_digest text,p_card uuid,p_language text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH approved AS MATERIALIZED (
    SELECT c.*
    FROM private.guest_active_cards c
    WHERE p_digest ~ '^[0-9a-f]{64}$'
      AND c.id=p_card AND c.slug=private.guest_canonical_slug(p_slug)
      AND EXISTS (
        SELECT FROM private.guest_sessions WHERE digest=p_digest AND metered_by IS NULL AND expires_at>now()
      )
      AND EXISTS (SELECT FROM private.access_policy WHERE singleton AND guests_enabled)
  )
  SELECT CASE WHEN p_language IS NULL THEN
    CASE WHEN jsonb_typeof(w.raw#>'{_source,source_entry_key}')='string' THEN
      jsonb_build_object('entryId',w.id,'dictionarySlug',d.slug,
        'sourceEntryKey',w.raw#>>'{_source,source_entry_key}','headword',c.word,
        'language',c.language_code,'contentVersion',w.content_version)
    END
  ELSE
    CASE WHEN translations.candidates IS NOT NULL THEN
      jsonb_build_object('entry',(public.dictionary_translation_source_v1(w.id)->'word') ||
          jsonb_build_object('dictionary_slug',d.slug,'content_version',w.content_version),
        'approved',jsonb_build_object('word',c.word,'definition',c.definition,'example',c.example),
        'candidates',translations.candidates)
    END
  END
  FROM approved c
  JOIN private.active_word_entries w ON w.id=c.entry_id
  JOIN public.dictionaries d ON d.id=w.dictionary_id
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('provider',t.provider,'overlay',t.overlay,
      'sourceContentRevision',t.source_content_revision,'policyVersion',t.translation_policy_version,
      'sourceFingerprint',t.source_fingerprint,'providerRevision',t.provider_revision)
      ORDER BY t.provider) AS candidates
    FROM public.word_entry_translations t
    WHERE p_language IS NOT NULL AND p_language ~ '^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$'
      AND split_part(p_language,'-',1)<>split_part(lower(c.language_code),'-',1)
      AND t.word_entry_id=w.id AND t.target_lang=p_language
      AND t.provider IN ('openai','gemini','deepl')
      AND t.status='ready' AND jsonb_typeof(t.overlay)='object'
      AND t.source_content_revision IS NOT NULL AND t.translation_policy_version IS NOT NULL
  ) translations ON p_language IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.guest_collection_media(text,text,uuid,text) FROM PUBLIC,anon,authenticated,authenticator,supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.guest_collection_media(text,text,uuid,text) TO service_role;

-- Game questions use only the already published preview text. Do not expose
-- bindings, dictionary IDs, private game packs or the learner's account.
CREATE TABLE private.guest_game_answers (
  digest text REFERENCES private.guest_sessions ON DELETE CASCADE,
  step integer CHECK (step>0),
  card_id uuid NOT NULL,
  collection_id uuid NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(digest,step)
);
ALTER TABLE private.guest_game_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.guest_game_answers FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;

-- A signed-out browser gets a new anonymous identity. Only its spent anonymous
-- allowance survives for the current UTC study day. No review or answer rows
-- are copied, so a later account never imports or pays again for them.
CREATE FUNCTION public.guest_restart_trial(p_previous text,p_next text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  prior private.guest_sessions;
  study_day date:=private.training_study_day_date_v1(now(),'UTC');
  training_used integer;
  game_used integer;
  deadline timestamptz;
BEGIN
  IF p_previous IS NULL OR p_previous !~ '^[0-9a-f]{64}$'
    OR p_next IS NULL OR p_next !~ '^[0-9a-f]{64}$' OR p_next=p_previous THEN
    RETURN '{"restarted":false}';
  END IF;

  SELECT * INTO prior FROM private.guest_sessions
    WHERE digest=p_previous AND metered_by IS NOT NULL AND expires_at>now() FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"restarted":false}'; END IF;

  IF prior.successor_digest IS NOT NULL THEN
    IF prior.successor_digest<>p_next THEN RETURN '{"restarted":false}'; END IF;
    SELECT expires_at INTO deadline FROM private.guest_sessions
      WHERE digest=p_next AND metered_by IS NULL AND expires_at>now();
    IF NOT FOUND THEN RETURN '{"restarted":false}'; END IF;
    RETURN jsonb_build_object('restarted',true,'expiresAt',deadline);
  END IF;

  SELECT count(*) INTO training_used FROM private.guest_reviews
    WHERE digest=p_previous AND private.training_study_day_date_v1(accepted_at,'UTC')=study_day;
  SELECT count(*) INTO game_used FROM private.guest_game_answers
    WHERE digest=p_previous AND private.training_study_day_date_v1(accepted_at,'UTC')=study_day;
  IF prior.carryover_study_day=study_day THEN
    training_used:=training_used+prior.carryover_exercises;
    game_used:=game_used+prior.carryover_games;
  END IF;

  -- Keep the carryover through the current study-day reset even if the old
  -- session expires sooner. A restart never sets a deadline over 24h ahead.
  deadline:=greatest(prior.expires_at,(study_day+1+time '04:00') AT TIME ZONE 'UTC');
  INSERT INTO private.guest_sessions(digest,expires_at,carryover_study_day,carryover_exercises,carryover_games)
    VALUES(p_next,deadline,study_day,training_used,game_used) ON CONFLICT(digest) DO NOTHING;
  IF NOT FOUND THEN RETURN '{"restarted":false}'; END IF;

  UPDATE private.guest_sessions SET successor_digest=p_next WHERE digest=p_previous;
  RETURN jsonb_build_object('restarted',true,'expiresAt',deadline);
END $$;
REVOKE ALL ON FUNCTION public.guest_restart_trial(text,text) FROM PUBLIC,anon,authenticated,authenticator,supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.guest_restart_trial(text,text) TO service_role;

CREATE FUNCTION public.guest_game(p_slug text,p_digest text,p_step integer,p_card uuid,p_size integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  cap integer;
  today integer;
  completed integer;
  topic_turn integer;
  study_day date := private.training_study_day_date_v1(now(),'UTC');
  topic uuid;
  n integer;
  batch jsonb;
  choices jsonb;
BEGIN
  SELECT CASE WHEN commercial_enabled THEN game_daily_limit END INTO cap
    FROM private.access_policy WHERE singleton AND guests_enabled FOR SHARE;
  IF NOT FOUND OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$'
    OR p_size IS NULL OR p_size NOT BETWEEN 1 AND 25 THEN RETURN '{"error":"login_required"}'; END IF;
  PERFORM FROM private.guest_sessions WHERE digest=p_digest AND metered_by IS NULL AND expires_at>now() FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"error":"login_required"}'; END IF;
  SELECT collection_id INTO topic FROM private.guest_collections WHERE slug=private.guest_canonical_slug(p_slug);
  SELECT count(*), count(*) FILTER (WHERE collection_id=topic),
    count(*) FILTER (WHERE private.training_study_day_date_v1(accepted_at,'UTC')=study_day)
    INTO completed,topic_turn,today FROM private.guest_game_answers WHERE digest=p_digest;
  SELECT today+CASE WHEN s.carryover_study_day=study_day THEN s.carryover_games ELSE 0 END
    INTO today FROM private.guest_sessions s WHERE s.digest=p_digest;

  WITH cards AS MATERIALIZED (
    SELECT DISTINCT ON (word) id,word,definition,position FROM private.guest_active_cards
    WHERE collection_id=topic AND language_code='nl' ORDER BY word,position
  ), numbered AS (
    SELECT *,row_number() OVER (ORDER BY position)-1 AS idx,count(*) OVER () AS total FROM cards
  ), ordered AS (
    SELECT *, (idx+total-topic_turn%total)%total AS ordinal FROM numbered
  )
  SELECT count(*),
    jsonb_agg(jsonb_build_object('id',id,'word',word,'definition',definition) ORDER BY ordinal)
      FILTER (WHERE ordinal<least(p_size,cap-today)),
    jsonb_agg(word ORDER BY ordinal) FILTER (WHERE ordinal<3 AND (cap IS NULL OR today<cap))
    INTO n,batch,choices FROM ordered;
  IF n<3 THEN RETURN '{"error":"not_found"}'; END IF;
  IF p_step IS NOT NULL THEN
    IF p_step<>completed+1 OR batch IS NULL OR p_card IS DISTINCT FROM (batch#>>'{0,id}')::uuid
      THEN RETURN '{"error":"stale_step"}'; END IF;
    INSERT INTO private.guest_game_answers(digest,step,card_id,collection_id) VALUES(p_digest,p_step,p_card,topic);
    today:=today+1;
    completed:=completed+1;
    batch:=NULL;
    choices:=NULL;
  END IF;
  RETURN jsonb_build_object('completed',completed,'questions',batch,'choices',choices,
    'allowance',CASE WHEN cap IS NOT NULL THEN jsonb_build_object('limit',cap,'used',today,
      'remaining',greatest(0,cap-today),'resetsAt',(study_day+1+time '04:00') AT TIME ZONE 'UTC') END);
END $$;
REVOKE ALL ON FUNCTION public.guest_game(text,text,integer,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.guest_game(text,text,integer,uuid,integer) TO service_role;

-- NULL selects the collection index without reading back any word text.
-- Browsing is independent of the budgets, but requires a live, unclaimed trial.
CREATE FUNCTION public.guest_library(p_slug text,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  selected_slug text;
  catalog jsonb;
  selected_words jsonb;
BEGIN
  IF p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$'
    OR NOT EXISTS (SELECT FROM private.access_policy WHERE singleton AND guests_enabled FOR SHARE) THEN
    RETURN '{"error":"login_required"}';
  END IF;
  PERFORM FROM private.guest_sessions
    WHERE digest=p_digest AND metered_by IS NULL AND expires_at>now() FOR SHARE;
  IF NOT FOUND THEN RETURN '{"error":"login_required"}'; END IF;

  IF p_slug IS NOT NULL THEN
    selected_slug:=private.guest_canonical_slug(p_slug);
    IF selected_slug IS NULL THEN RETURN '{"error":"not_found"}'; END IF;
  END IF;

  WITH published AS MATERIALIZED (
    SELECT slug FROM private.guest_collections WHERE slug=private.guest_canonical_slug(slug)
  ), topics AS (
    SELECT c.slug,
      jsonb_build_object('slug',c.slug,'title',c.name,'language',c.language_code,'level',c.level,
        'count',count(*),'started',count(r.entry_id),
        'gamesAvailable',c.language_code='nl' AND count(DISTINCT c.word)>=3) AS summary,
      jsonb_agg(jsonb_build_object('word',c.word,'definition',c.definition,
        'example',c.example,'started',r.entry_id IS NOT NULL) ORDER BY c.position)
        FILTER (WHERE c.slug=selected_slug) AS words
    FROM published p JOIN private.guest_active_cards c ON c.slug=p.slug
    LEFT JOIN private.guest_reviews r ON r.digest=p_digest AND r.entry_id=c.entry_id
    GROUP BY c.slug,c.name,c.language_code,c.level
  )
  SELECT (SELECT jsonb_agg(summary ORDER BY slug) FROM topics),
         (SELECT words FROM topics WHERE slug=selected_slug)
    INTO catalog,selected_words;
  IF selected_slug IS NOT NULL AND selected_words IS NULL THEN RETURN '{"error":"not_found"}'; END IF;
  RETURN jsonb_build_object('collections',coalesce(catalog,'[]'::jsonb),
                            'words',coalesce(selected_words,'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.guest_library(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.guest_library(text,text) TO service_role;

CREATE FUNCTION public.guest_trial(p_slug text,p_digest text,p_step integer,p_card uuid,p_rating integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  meta jsonb;
  next_card private.guest_active_cards;
  done integer;
  metered uuid;
  cap integer;
  today integer;
  started integer;
  started_today integer;
  study_day date := private.training_study_day_date_v1(now(),'UTC');
BEGIN
  IF NOT EXISTS (SELECT FROM private.access_policy WHERE singleton AND guests_enabled FOR SHARE)
    OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN
    RETURN '{"error":"login_required"}';
  END IF;
  SELECT daily_limit INTO cap FROM private.access_policy WHERE singleton AND commercial_enabled;
  p_slug:=private.guest_canonical_slug(p_slug);
  SELECT jsonb_build_object('slug',slug,'title',name,'language',language_code,'level',level,
    'count',count(*),'gamesAvailable',language_code='nl' AND count(DISTINCT word)>=3,
    'examples',(array_agg(word ORDER BY position))[1:3])
  INTO meta FROM private.guest_active_cards WHERE slug=p_slug
  GROUP BY slug,name,language_code,level;
  IF meta IS NULL THEN RETURN '{"error":"not_found"}'; END IF;

  IF p_step IS NULL THEN
    INSERT INTO private.guest_sessions(digest) VALUES(p_digest) ON CONFLICT DO NOTHING;
  END IF;
  SELECT metered_by INTO metered FROM private.guest_sessions
    WHERE digest=p_digest AND expires_at>now() FOR UPDATE;
  IF NOT FOUND OR metered IS NOT NULL THEN RETURN '{"error":"login_required"}'; END IF;
  SELECT count(*), count(*) FILTER (WHERE private.training_study_day_date_v1(accepted_at,'UTC')=study_day)
    INTO done,today FROM private.guest_reviews WHERE digest=p_digest;
  SELECT today+CASE WHEN s.carryover_study_day=study_day THEN s.carryover_exercises ELSE 0 END
    INTO today FROM private.guest_sessions s WHERE s.digest=p_digest;
  FOR attempt IN 1..2 LOOP
    SELECT c.* INTO next_card FROM private.guest_active_cards c
      WHERE c.slug=p_slug AND (cap IS NULL OR today<cap) AND NOT EXISTS
        (SELECT FROM private.guest_reviews r WHERE r.digest=p_digest AND r.entry_id=c.entry_id)
      ORDER BY c.position LIMIT 1;
    EXIT WHEN p_step IS NULL OR attempt=2;
    IF cap IS NOT NULL AND today>=cap THEN RETURN '{"error":"stale_step"}'; END IF;
    IF p_step<>done+1 OR next_card.id IS NULL OR p_card IS DISTINCT FROM next_card.id
       OR p_rating IS NULL OR p_rating NOT BETWEEN 0 AND 4 THEN
      RETURN '{"error":"stale_step"}';
    END IF;
    INSERT INTO private.guest_reviews VALUES(p_digest,p_step,p_card,next_card.entry_id,p_rating);
    done:=done+1;
    today:=today+1;
  END LOOP;
  -- A shared meaning is skipped in every collection. Only actual actions in
  -- this collection advance its current study-day session.
  SELECT count(*), count(*) FILTER (WHERE r.card_id=c.id
    AND private.training_study_day_date_v1(r.accepted_at,'UTC')=study_day)
    INTO started,started_today FROM private.guest_reviews r JOIN private.guest_active_cards c
    ON c.entry_id=r.entry_id AND c.slug=p_slug WHERE r.digest=p_digest;
  RETURN meta||jsonb_build_object('completed',done,'started',started,'startedToday',started_today,
    'allowance',CASE WHEN cap IS NOT NULL THEN jsonb_build_object('limit',cap,'used',today,
      'remaining',greatest(0,cap-today),'resetsAt',(study_day+1+time '04:00') AT TIME ZONE 'UTC') END,
    'card',CASE WHEN next_card.id IS NOT NULL
    THEN jsonb_build_object('id',next_card.id,'word',next_card.word,
      'definition',next_card.definition,'example',next_card.example) END);
END $$;

CREATE FUNCTION private.import_guest_rating(p_user uuid,p_entry uuid,p_rating integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  target uuid;
  event uuid:=gen_random_uuid();
  revision text;
  mode_id constant text:='word-to-definition';
BEGIN
  IF private.entry_access_v1(p_user,p_entry,'train') IS NOT TRUE THEN RETURN false; END IF;
  target:=private.learning_entry_v1(p_user,p_entry);
  IF target IS NULL OR EXISTS (SELECT FROM public.user_card_status
    WHERE user_id=p_user AND entry_id=target AND card_type_id=mode_id) THEN RETURN false; END IF;
  PERFORM private.begin_guest_exercise(p_user,event);
  PERFORM public.perform_platform_v2_card_action_as_principal(p_user,'start-learning',target,
    mode_id,'untracked',NULL,NULL,NULL,event,NULL,'first_party',NULL,NULL::uuid);
  PERFORM private.end_guest_exercise(p_user,event);
  -- A new word has only a Learn action, no invented review grade.
  IF p_rating=0 THEN RETURN true; END IF;
  SELECT state_revision::text INTO STRICT revision FROM public.user_card_status
    WHERE user_id=p_user AND entry_id=target AND card_type_id=mode_id;
  event:=gen_random_uuid();
  PERFORM private.begin_guest_exercise(p_user,event);
  PERFORM public.perform_platform_v2_card_action_as_principal(p_user,'review-card',target,
    mode_id,revision,NULL,NULL,(ARRAY['fail','hard','success','easy'])[p_rating],
    event,NULL,'first_party',NULL,NULL::uuid);
  PERFORM private.end_guest_exercise(p_user,event);
  RETURN true;
EXCEPTION WHEN raise_exception OR insufficient_privilege THEN
  IF SQLERRM IN ('platform_card_state_conflict','platform_action_not_available',
    'training_session_member_not_available','platform_card_known_conflict',
    'card_is_known','training_pair_excluded','entry_not_accessible',
    'platform_v2_entry_not_accessible','platform_entry_not_accessible','training_pair_not_available') THEN RETURN false; END IF;
  RAISE;
END $$;
REVOKE ALL ON FUNCTION private.import_guest_rating(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Account budgets follow the trial on sign-in, independently of whether the
-- learner saves its history. Lock the trial before stopping anonymous writes or
-- charging either budget, including when a claim request arrives first.
CREATE FUNCTION public.guest_meter_trial_v2(p_digest text,p_user uuid,p_timezone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  trial private.guest_sessions%ROWTYPE;
  zone_name text;
  budget_window record;
  charges integer;
BEGIN
  IF p_user IS NULL OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN
    RETURN '{"metered":false}';
  END IF;
  SELECT * INTO trial FROM private.guest_sessions
    WHERE digest=p_digest AND expires_at>now() FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"metered":false}'; END IF;
  IF trial.metered_by IS NOT NULL THEN RETURN jsonb_build_object('metered',trial.metered_by=p_user); END IF;

  -- Use the browser's zone before either counter is read or charged. Only
  -- initialize a new Free learner whose scheduling zone is still the default.
  IF p_timezone <> 'UTC' AND length(p_timezone)<=64
    AND EXISTS (SELECT FROM auth.users WHERE id=p_user AND created_at>=trial.opened_at)
    AND EXISTS (SELECT FROM pg_timezone_names WHERE name=p_timezone) THEN
    -- Take the existing Train start lock before locking its settings row.
    PERFORM pg_advisory_xact_lock(hashtext('training-active-run:'||p_user::text));
    PERFORM FROM public.user_settings
      WHERE user_id=p_user AND training_schedule_timezone='UTC' FOR NO KEY UPDATE;
    IF FOUND AND private.effective_learning_tier_v1(p_user,private.training_reference_now_v1())='free'
      AND NOT EXISTS (SELECT FROM public.training_sessions WHERE user_id=p_user)
      AND NOT EXISTS (SELECT FROM public.user_card_action_events WHERE user_id=p_user)
      AND NOT EXISTS (SELECT FROM public.user_training_exercise_action_events WHERE user_id=p_user)
      AND NOT EXISTS (SELECT FROM private.word_games_answers WHERE user_id=p_user)
      AND NOT EXISTS (SELECT FROM private.daily_exercise_usage WHERE user_id=p_user)
      AND NOT EXISTS (SELECT FROM private.daily_game_usage WHERE user_id=p_user)
      AND NOT EXISTS (SELECT FROM private.guest_claims WHERE user_id=p_user) THEN
      UPDATE public.user_settings SET training_schedule_timezone=p_timezone WHERE user_id=p_user;
    END IF;
  END IF;

  zone_name:=private.training_user_timezone_v1(p_user);
  SELECT * INTO budget_window FROM private.daily_exercise_window(p_user);
  IF FOUND THEN
    SELECT count(*) INTO charges FROM private.guest_reviews WHERE digest=p_digest
      AND private.training_study_day_date_v1(accepted_at,zone_name)=budget_window.day_key;
    IF charges>0 THEN
      INSERT INTO private.daily_exercise_usage AS u(user_id,study_date,used)
      VALUES(p_user,budget_window.day_key,charges)
      ON CONFLICT(user_id,study_date) DO UPDATE SET used=u.used+excluded.used;
    END IF;
  END IF;

  SELECT * INTO budget_window FROM private.game_window(p_user);
  IF FOUND THEN
    SELECT count(*) INTO charges FROM private.guest_game_answers WHERE digest=p_digest
      AND private.training_study_day_date_v1(accepted_at,zone_name)=budget_window.day_key;
    IF charges>0 THEN
      INSERT INTO private.daily_game_usage AS u(user_id,study_date,used)
      VALUES(p_user,budget_window.day_key,charges)
      ON CONFLICT(user_id,study_date) DO UPDATE SET used=u.used+excluded.used;
    END IF;
  END IF;
  UPDATE private.guest_sessions SET metered_by=p_user WHERE digest=p_digest;
  RETURN '{"metered":true}';
END $$;

CREATE FUNCTION public.guest_meter_trial(p_digest text,p_user uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT public.guest_meter_trial_v2(p_digest,p_user,NULL)
$$;
REVOKE ALL ON FUNCTION public.guest_meter_trial(text,uuid),public.guest_meter_trial_v2(text,uuid,text)
  FROM PUBLIC,anon,authenticated,authenticator,supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.guest_meter_trial(text,uuid),public.guest_meter_trial_v2(text,uuid,text) TO service_role;

-- Only settings created with a new auth account can adopt a guest choice.
-- In particular, an explicit write of the default 'en' still consumes eligibility.
CREATE TABLE private.guest_translation_defaults (
  user_id uuid PRIMARY KEY REFERENCES public.user_settings(user_id) ON DELETE CASCADE
);
ALTER TABLE private.guest_translation_defaults ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.guest_translation_defaults FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;

CREATE FUNCTION private.mark_guest_translation_default()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  INSERT INTO private.guest_translation_defaults(user_id)
  SELECT user_id FROM public.user_settings
  WHERE user_id=NEW.id AND translation_lang='en' AND material_preferences_revision=0;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.mark_guest_translation_default() FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;

-- PostgreSQL runs triggers in name order. This fires after trg_user_settings_seed.
CREATE TRIGGER trg_user_settings_seed_guest_translation AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION private.mark_guest_translation_default();

CREATE FUNCTION private.clear_guest_translation_default()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  DELETE FROM private.guest_translation_defaults WHERE user_id=NEW.user_id;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.clear_guest_translation_default() FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;
CREATE TRIGGER guest_translation_default_written AFTER UPDATE OF translation_lang ON public.user_settings
FOR EACH ROW EXECUTE FUNCTION private.clear_guest_translation_default();

CREATE FUNCTION public.guest_adopt_translation(p_digest text,p_user uuid,p_slug text,p_language text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  source_language text;
  settings public.user_settings%ROWTYPE;
  offered jsonb;
  selection jsonb;
  queue_starter boolean;
BEGIN
  IF p_user IS NULL OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$'
    OR p_language IS NULL OR p_language='off' OR length(p_language)>35
    OR p_language !~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$' THEN
    RETURN '{"adopted":false}';
  END IF;

  PERFORM FROM private.guest_sessions s JOIN auth.users u ON u.id=s.metered_by
    WHERE s.digest=p_digest AND s.expires_at>now() AND s.metered_by=p_user
      AND u.created_at>=s.opened_at FOR SHARE OF s;
  IF NOT FOUND THEN RETURN '{"adopted":false}'; END IF;

  SELECT c.language_code INTO source_language FROM private.guest_active_cards c
    WHERE c.slug=private.guest_canonical_slug(p_slug) LIMIT 1;
  IF source_language IS NULL OR split_part(lower(source_language),'-',1)=split_part(p_language,'-',1) THEN
    RETURN '{"adopted":false}';
  END IF;

  SELECT * INTO settings FROM public.user_settings WHERE user_id=p_user FOR UPDATE;
  IF NOT FOUND OR settings.material_preferences_revision<>0 OR settings.translation_lang IS DISTINCT FROM 'en'
    OR settings.preferences->>'onboardingCompleted'='true'
    OR settings.preferences->>'onboardingInitialLanguagesChosen'='true'
    OR NOT EXISTS (SELECT FROM private.guest_translation_defaults WHERE user_id=p_user) THEN
    RETURN '{"adopted":false}';
  END IF;

  SELECT options INTO offered FROM private.pending_learning_language_choices WHERE user_id=p_user;
  IF FOUND THEN
    -- A valid active publication also permits choosing its source language when
    -- that language is absent from the starter offer, like an added language.
    queue_starter:=private.starter_language_offer_v1(p_user,offered,settings.language_code)
      @> jsonb_build_array(jsonb_build_object('code',source_language));
  ELSE
    SELECT EXISTS (SELECT FROM private.starter_training_catalog_v1(p_user) c WHERE c.language_code=source_language)
    INTO queue_starter;
  END IF;

  selection:=jsonb_set(settings.material_preferences,'{learningLanguages}',jsonb_build_array(
    jsonb_build_object('code',source_language,'paused',false)));
  IF NOT coalesce(public.is_valid_account_material_preferences_v1(selection),false) THEN
    RETURN '{"adopted":false}';
  END IF;
  UPDATE public.user_settings SET material_preferences=selection,
    material_preferences_revision=material_preferences_revision+1, language_code=source_language,
    translation_lang=p_language, preferences=coalesce(preferences,'{}'::jsonb) ||
      '{"onboardingCompleted":true,"onboardingInitialLanguagesChosen":false}'::jsonb,
    updated_at=now() WHERE user_id=p_user;
  IF queue_starter THEN PERFORM private.queue_starter_language_v1(p_user,source_language); END IF;
  DELETE FROM private.pending_learning_language_choices WHERE user_id=p_user;
  RETURN '{"adopted":true}';
END $$;
REVOKE ALL ON FUNCTION public.guest_adopt_translation(text,uuid,text,text) FROM PUBLIC,anon,authenticated,authenticator,supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.guest_adopt_translation(text,uuid,text,text) TO service_role;

CREATE FUNCTION public.resolve_trial_collection_v2(p_slug text,p_digest text,p_user uuid,p_claim boolean,p_timezone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  meta jsonb;
  game_total integer:=0;
  total integer:=0;
  imported integer:=0;
  trial private.guest_sessions;
  answer record;
BEGIN
  IF p_user IS NULL OR p_claim IS NULL THEN RETURN '{"error":"login_required"}'; END IF;
  p_slug:=private.guest_canonical_slug(p_slug);
  SELECT jsonb_build_object('slug',slug,'title',name,'language',language_code,'level',level,
    'collectionId',collection_id,'count',approved_count,'examples',(array_agg(word ORDER BY position))[1:3])
  INTO meta FROM private.guest_active_cards WHERE slug=p_slug
    AND private.entry_access_v1(p_user,entry_id,'browse')
  GROUP BY slug,name,language_code,level,collection_id,approved_count;
  IF meta IS NULL THEN RETURN '{"error":"not_found"}'; END IF;
  SELECT * INTO trial FROM private.guest_sessions WHERE digest=p_digest AND expires_at>now() FOR UPDATE;
  IF FOUND AND (trial.metered_by IS NULL OR trial.metered_by=p_user) THEN
    SELECT count(*) INTO game_total FROM private.guest_game_answers WHERE digest=p_digest;
    SELECT count(*) INTO total FROM private.guest_reviews WHERE digest=p_digest;
  END IF;
  IF NOT p_claim THEN
    RETURN meta||jsonb_build_object('completed',CASE WHEN trial.claimed_by IS NULL
      AND NOT EXISTS(SELECT FROM private.guest_claims WHERE user_id=p_user) THEN total ELSE 0 END,
      'gameCompleted',CASE WHEN trial.claimed_by IS NULL AND NOT EXISTS(
        SELECT FROM private.guest_claims WHERE user_id=p_user) THEN game_total ELSE 0 END);
  END IF;
  IF (total>0 OR game_total>0) AND trial.claimed_by IS NULL THEN
    PERFORM public.guest_meter_trial_v2(p_digest,p_user,p_timezone);
    INSERT INTO private.guest_claims VALUES(p_user) ON CONFLICT DO NOTHING;
    IF FOUND THEN
      FOR answer IN SELECT r.* FROM private.guest_reviews r
        JOIN private.guest_active_cards c ON c.id=r.card_id AND c.entry_id=r.entry_id
        WHERE r.digest=p_digest ORDER BY r.step
      LOOP
        IF private.import_guest_rating(p_user,answer.entry_id,answer.rating) THEN imported:=imported+1; END IF;
      END LOOP;
      UPDATE private.guest_sessions SET claimed_by=p_user,saved=imported WHERE digest=p_digest;
    END IF;
  ELSE
    imported:=CASE WHEN trial.claimed_by=p_user THEN trial.saved ELSE 0 END;
  END IF;
  RETURN jsonb_build_object('saved',imported,'skipped',total-imported);
END $$;

CREATE FUNCTION public.resolve_trial_collection(p_slug text,p_digest text,p_user uuid,p_claim boolean)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT public.resolve_trial_collection_v2(p_slug,p_digest,p_user,p_claim,NULL)
$$;
REVOKE ALL ON FUNCTION public.resolve_trial_collection(text,text,uuid,boolean),
  public.resolve_trial_collection_v2(text,text,uuid,boolean,text)
  FROM PUBLIC,anon,authenticated,authenticator,supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.resolve_trial_collection(text,text,uuid,boolean),
  public.resolve_trial_collection_v2(text,text,uuid,boolean,text) TO service_role;
REVOKE ALL ON FUNCTION public.guest_trial(text,text,integer,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.guest_trial(text,text,integer,uuid,integer) TO service_role;
-- Preserve the next public word only inside the normal eligible candidate set.
-- Never inject a guest entry into an account plan or override review order.
CREATE FUNCTION private.claimed_guest_successor(learner uuid,topic uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT c.entry_id FROM private.guest_sessions s
  JOIN private.guest_active_cards c ON c.collection_id=topic
  WHERE s.claimed_by=learner AND s.expires_at>now()
    AND EXISTS (SELECT FROM private.guest_reviews r JOIN private.guest_cards g ON g.id=r.card_id
      WHERE r.digest=s.digest AND g.collection_id=topic)
    AND NOT EXISTS (SELECT FROM private.guest_reviews r
      WHERE r.digest=s.digest AND r.entry_id=c.entry_id)
  ORDER BY c.position LIMIT 1
$$;
REVOKE ALL ON FUNCTION private.claimed_guest_successor(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX guest_claimed_session ON private.guest_sessions(claimed_by) WHERE claimed_by IS NOT NULL;

DO $continuation$
DECLARE
  body text := pg_get_functiondef('private.training_session_members_v1(uuid,text[],uuid,text,text,jsonb,text,integer,text[],uuid[])'::regprocedure);
  marker text := 'ORDER BY selection_order) AS items FROM candidates';
BEGIN
  IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Missing training candidate ordering'; END IF;
  EXECUTE replace(body, marker, $order$ORDER BY
    CASE WHEN p_list_id IS NOT NULL AND p_list_type='curated' AND p_card_filter='new'
      AND p_card_type_ids=ARRAY['word-to-definition']::text[] AND queue_source='new'
      AND entry_id=(SELECT private.claimed_guest_successor(p_user_id,p_list_id))
    THEN 0 ELSE 1 END, selection_order) AS items FROM candidates$order$);
END
$continuation$;

NOTIFY pgrst,'reload schema';
COMMIT;
