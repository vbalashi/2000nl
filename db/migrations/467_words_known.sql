BEGIN;

-- One opaque server plan is the idempotency key for confirmation and Undo.
-- Keep only exact result identities, a state digest and the minimal post-image
-- needed for a conditional Undo. The browser never supplies card revisions.
CREATE TABLE private.words_known_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  groups uuid[] NOT NULL, query text NOT NULL, language text NOT NULL, dictionaries uuid[],
  filters jsonb NOT NULL, material jsonb, select_all boolean NOT NULL, category text NOT NULL,
  action text NOT NULL, directions text[] NOT NULL,
  members jsonb NOT NULL, state_digest bytea NOT NULL,
  receipt jsonb, post_image jsonb, expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes'
);
CREATE INDEX words_known_plans_owner ON private.words_known_plans(user_id,expires_at);
CREATE INDEX words_known_plans_expiry ON private.words_known_plans(expires_at,id);
ALTER TABLE private.words_known_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.words_known_plans FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;

CREATE FUNCTION private.words_known_principal_v1(learner uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF learner IS NULL OR coalesce(nullif(current_setting('request.jwt.claim.role',true),''),
      nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role') IS DISTINCT FROM 'service_role'
    OR NOT coalesce(private.admission_allowed(learner),false)
    OR NOT EXISTS (SELECT FROM auth.users WHERE id=learner AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
END;
$$;

-- Use the same ID-only, unpaged search as Games and training. A group is
-- only a selector within authorized hits, never authority to add its siblings.
CREATE FUNCTION private.words_known_members_v1(plan private.words_known_plans)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE
  prefs jsonb;
  selection jsonb;
  page jsonb;
  found_groups integer;
  selected_groups integer;
  selected_meanings integer;
  result jsonb;
BEGIN
  SELECT material_preferences INTO prefs FROM public.user_settings WHERE user_id=plan.user_id;
  IF coalesce(prefs->'learningLanguages','[]'::jsonb)<>'[]'::jsonb
    AND NOT (prefs->'learningLanguages' @> jsonb_build_array(jsonb_build_object('code',plan.language,'paused',false))) THEN
    RAISE EXCEPTION 'entry_not_accessible' USING ERRCODE='42501';
  END IF;
  selection := plan.filters || jsonb_build_object('dictionaryIds',plan.dictionaries,'materialSelection',
    jsonb_build_object('schemaVersion',1,'allowedLanguageCodes',jsonb_build_array(plan.language),
      'disabledDictionaryIds',coalesce(prefs->'disabledDictionaryIds','[]'::jsonb)));
  IF plan.material IS NOT NULL THEN
    -- Dictionary permissions do not authorize a restricted catalog list.
    -- Check this even for an unfiltered collection or a headword query.
    IF plan.material->>'kind'='collection' AND plan.material->>'collectionType'='curated'
      AND NOT EXISTS (SELECT FROM public.word_lists l WHERE l.id=(plan.material->>'id')::uuid
        AND private.curated_collection_in_catalog_v1(plan.user_id,l.id)) THEN
      RAISE EXCEPTION 'entry_not_accessible' USING ERRCODE='42501';
    END IF;
    -- Fail closed during an upgrade before the projection reader is installed.
    IF plan.material ?| ARRAY['progress','contains']
        AND to_regprocedure('private.valid_collection_projection_v1(jsonb)') IS NULL THEN
      RAISE EXCEPTION 'selection_unavailable' USING ERRCODE='22023';
    END IF;
    selection := selection || jsonb_build_object('material',plan.material);
  END IF;
  IF btrim(plan.query)<>'' THEN
    IF NOT private.dictionary_search_index_ready_v1() THEN
      RAISE EXCEPTION 'selection_unavailable' USING ERRCODE='22023';
    END IF;
    page := private.search_library_headwords_v1(plan.user_id,false,plan.query,plan.language,
      plan.dictionaries,100,NULL,selection || '{"trainingUnpaged":true}'::jsonb);
    IF jsonb_typeof(page->'items') IS DISTINCT FROM 'array' OR page ? 'error'
      OR coalesce((page#>>'{page,hasMore}')::boolean,false) THEN
      RAISE EXCEPTION 'selection_unavailable' USING ERRCODE='22023';
    END IF;
  END IF;
  WITH hits AS MATERIALIZED (
    SELECT entry_id FROM private.library_category_entry_ids_v1(plan.user_id,selection) WHERE page IS NULL
    UNION ALL
    SELECT DISTINCT (item#>>'{entry,id}')::uuid FROM jsonb_array_elements(page->'items') item
    WHERE page IS NOT NULL
  ), articles AS (
    SELECT b.word_entry_id, g.id FROM private.source_entry_bindings b
    JOIN private.article_members_v1 g ON g.management_kind='source' AND g.dictionary_id=b.dictionary_id
      AND g.identity_scheme_version=b.identity_scheme_version AND g.source_group_key=b.source_group_key
    WHERE b.binding_state='active'
    UNION ALL SELECT singleton_entry_id,id FROM private.article_members_v1 WHERE management_kind='user'
  ), scoped AS MATERIALIZED (
    SELECT a.id AS gid,e.id,e.content_version,plan.select_all<>(a.id=ANY(plan.groups)) AS selected
    FROM hits h JOIN articles a ON a.word_entry_id=h.entry_id
    JOIN private.active_word_entries e ON e.id=h.entry_id AND e.language_code=plan.language
    WHERE NOT private.is_pointer_only_dictionary_entry_v1(e.raw)
      AND NOT private.dictionary_entry_reference_only_v1(e.management_kind,e.raw)
  ), limits AS MATERIALIZED (
    SELECT count(DISTINCT gid) AS articles,count(*) AS meanings FROM scoped WHERE selected
  ), links AS MATERIALIZED (
    SELECT * FROM private.progress_links_v1(plan.user_id,plan.language,prefs->'disabledDictionaryIds')
  ), chosen AS (
    SELECT s.gid,s.id AS original,s.content_version AS original_version,
      dst.id AS schedule,dst.content_version AS schedule_version,l.run_id
    FROM scoped s
    LEFT JOIN private.training_links l ON l.user_id=plan.user_id AND l.source_entry_id=s.id
    LEFT JOIN links ON links.src=s.id
    JOIN private.active_word_entries dst ON dst.id=coalesce(links.dst,s.id)
    WHERE (SELECT articles<=2500 AND meanings<=5000 FROM limits)
      AND s.selected AND (l.source_entry_id IS NULL OR links.dst IS NOT NULL)
      AND private.entry_access_v1(plan.user_id,s.id,'train')
      AND (dst.id=s.id OR private.entry_access_v1(plan.user_id,dst.id,'train'))
  )
  SELECT (SELECT count(DISTINCT gid) FROM scoped WHERE gid=ANY(plan.groups)),
    (SELECT articles FROM limits),(SELECT meanings FROM limits),
    coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.gid,c.original),'[]'::jsonb)
    INTO found_groups,selected_groups,selected_meanings,result FROM chosen c;
  IF found_groups<>cardinality(plan.groups) THEN
    RAISE EXCEPTION 'selection_changed' USING ERRCODE='40001';
  END IF;
  IF selected_groups>2500 OR selected_meanings>5000 THEN
    RAISE EXCEPTION 'selection_too_broad' USING ERRCODE='22023';
  END IF;
  RETURN result;
END;
$$;

-- The two directions are projected together even when the learner changes
-- only one. Clearing a mark reveals the pre-existing FSRS memory state.
CREATE FUNCTION private.words_known_decisions_v1(plan private.words_known_plans, undo boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  WITH active AS MATERIALIZED (
    SELECT m.entry_id,m.card_type_id FROM public.training_active_runs a
    JOIN public.training_sessions s ON s.id=a.session_id AND s.user_id=a.user_id
    JOIN public.training_session_members m ON m.session_id=s.id
    WHERE a.user_id=plan.user_id AND s.exercise_family='meaning'
      AND s.completed_at IS NULL AND s.superseded_at IS NULL
      AND m.consumed_at IS NULL AND m.unavailable_at IS NULL
    UNION SELECT p.entry_id,p.card_type_id FROM private.training_current_card_permits p
      WHERE p.user_id=plan.user_id AND p.target_id IS NULL AND private.current_training_permit_valid_v1(p)
  ), entries AS (
    SELECT DISTINCT (item->>'schedule')::uuid AS id FROM jsonb_array_elements(plan.members) item
  ), cards AS MATERIALIZED (
    SELECT e.id,d.mode,s.state_revision AS rev,k.id AS mark_id,k.revision AS mark_rev,
      -- Untracked cards have no schedule revision. Their append-only mark
      -- history detects a later mark/clear cycle even if both end unmarked.
      CASE WHEN s.state_revision IS NULL THEN (SELECT count(*) FROM public.user_card_known_marks h
        WHERE h.user_id=plan.user_id AND h.entry_id=e.id AND h.card_type_id=d.mode) END AS generation,
      private.word_progress_direction_v1(false,s.fsrs_enabled,s.hidden,s.fsrs_stability,t.graduation_threshold)>=2 AS learned,
      coalesce(s.hidden,false) OR coalesce(s.frozen_until>private.training_reference_now_v1(),false)
        OR a.entry_id IS NOT NULL OR private.training_pair_excluded_v1(plan.user_id,'meaning',e.id,NULL,NULL,d.mode) AS protected
    FROM entries e CROSS JOIN (VALUES ('word-to-definition'),('definition-to-word')) d(mode)
    CROSS JOIN public.training_scenarios t
    LEFT JOIN public.user_card_status s ON s.user_id=plan.user_id AND s.entry_id=e.id AND s.card_type_id=d.mode
    LEFT JOIN public.user_card_known_marks k ON k.user_id=plan.user_id AND k.entry_id=e.id AND k.card_type_id=d.mode AND k.cleared_at IS NULL
    LEFT JOIN active a ON a.entry_id=e.id AND a.card_type_id=d.mode
    WHERE t.id='understanding' AND t.graduation_threshold IS NOT NULL
  ), candidates AS (
    SELECT c.*,c.learned OR c.mark_id IS NOT NULL AS known,
      CASE WHEN undo THEN prev.id IS NOT NULL ELSE c.mode=ANY(plan.directions)
        AND CASE WHEN plan.action='mark' THEN NOT c.learned AND c.mark_id IS NULL ELSE c.mark_id IS NOT NULL END END AS requested,
      undo AND (prev.rev IS DISTINCT FROM c.rev OR prev.mark_id IS DISTINCT FROM c.mark_id
        OR prev.mark_rev IS DISTINCT FROM c.mark_rev OR prev.generation IS DISTINCT FROM c.generation) AS stale
    FROM cards c LEFT JOIN jsonb_to_recordset(plan.post_image)
      AS prev(id uuid,mode text,rev uuid,mark_id uuid,mark_rev uuid,generation bigint) ON prev.id=c.id AND prev.mode=c.mode
  ), decisions AS MATERIALIZED (
    SELECT c.*,requested AND NOT protected AND NOT stale AS change FROM candidates c
  ), meanings AS (
    SELECT id,bool_and(known) AS before_known,bool_and(known) FILTER (WHERE mode=ANY(plan.directions)) AS selected_known,
      bool_and(CASE WHEN change THEN learned OR ((plan.action='mark')<>undo) ELSE known END) AS after_known,
      count(*) FILTER (WHERE change) AS changes,count(*) FILTER (WHERE requested AND NOT change) AS skipped
    FROM decisions GROUP BY id
  )
  SELECT jsonb_build_object(
    'digest',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(c) ORDER BY id,mode),'[]'::jsonb)::text,'UTF8')),'hex') FROM cards c),
    'changes',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'mode',mode,'rev',rev,
      'mark_id',mark_id,'mark_rev',mark_rev) ORDER BY id,mode),'[]'::jsonb) FROM decisions WHERE change),
    'counts',jsonb_build_object('articleCount',(SELECT count(DISTINCT item->>'gid') FROM jsonb_array_elements(plan.members) item),
      'meaningCount',count(*),'knownBefore',count(*) FILTER (WHERE before_known),
      'knownAfter',count(*) FILTER (WHERE after_known),'knownInDirection',count(*) FILTER (WHERE selected_known),
      'changedMeaningCount',count(*) FILTER (WHERE changes>0),'changedDirectionCount',coalesce(sum(changes),0),
      'protectedDirectionCount',coalesce(sum(skipped),0)))
  FROM meanings;
$$;

-- A batch is an explicit manual overlay, not a review, first encounter or
-- decision about an adjacent direction. Ordinary actions retain their legacy
-- paired-Undo and automatic enrollment behavior. These events are server-only.
CREATE FUNCTION private.words_known_bulk_event_v1(event_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS (SELECT FROM public.user_card_action_events
    WHERE id=event_id AND action IN ('bulk-mark-known','bulk-undo-known'))
$$;
CREATE OR REPLACE TRIGGER known_meaning_familiarity AFTER INSERT OR UPDATE OF cleared_at ON public.user_card_known_marks
  FOR EACH ROW WHEN (NOT private.words_known_bulk_event_v1(coalesce(NEW.undo_event_id,NEW.mark_event_id)))
  EXECUTE FUNCTION private.known_meaning_familiarity_v1();
CREATE OR REPLACE TRIGGER sync_shared_meaning_known_mark AFTER INSERT OR UPDATE OF cleared_at ON public.user_card_known_marks
  FOR EACH ROW WHEN (NOT private.words_known_bulk_event_v1(coalesce(NEW.undo_event_id,NEW.mark_event_id)))
  EXECUTE FUNCTION private.sync_shared_meaning_known_mark();

-- Compare and rotate precisely the affected state tokens. The mutation leaves
-- all learning and review fields intact, including a previously unset due date.
CREATE FUNCTION private.write_words_known_v1(plan private.words_known_plans, changes jsonb, undo boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  adding boolean := (plan.action='mark')<>undo;
  operation text := CASE WHEN adding THEN 'bulk-mark-known' ELSE 'bulk-undo-known' END;
  affected integer;
  events jsonb;
  post_image jsonb;
BEGIN
  WITH selected AS (
    SELECT * FROM jsonb_to_recordset(changes) AS c(id uuid,mode text,rev uuid)
  ), updated AS (
    UPDATE public.user_card_status s SET state_revision=gen_random_uuid()
    FROM selected c WHERE s.user_id=plan.user_id AND s.entry_id=c.id AND s.card_type_id=c.mode AND s.state_revision=c.rev
    RETURNING s.entry_id
  )
  SELECT (SELECT count(*) FROM updated)+(SELECT count(*) FROM selected c WHERE rev IS NULL AND NOT EXISTS (
    SELECT FROM public.user_card_status s WHERE s.user_id=plan.user_id AND s.entry_id=c.id AND s.card_type_id=c.mode))
    INTO affected;
  IF affected<>jsonb_array_length(changes) THEN RAISE EXCEPTION 'selection_changed' USING ERRCODE='40001'; END IF;

  WITH created AS (
    INSERT INTO public.user_card_action_events(user_id,entry_id,card_type_id,action,action_payload_hash)
    SELECT plan.user_id,c.id,c.mode,operation,
      encode(sha256(convert_to(jsonb_build_array(plan.id,operation,c.id,c.mode)::text,'UTF8')),'hex')
    FROM jsonb_to_recordset(changes) AS c(id uuid,mode text)
    RETURNING id AS event_id,entry_id AS id,card_type_id AS mode
  )
  SELECT coalesce(jsonb_agg(to_jsonb(e)),'[]'::jsonb) INTO events FROM created e;
  IF adding THEN
    INSERT INTO public.user_card_known_marks(user_id,entry_id,card_type_id,mark_event_id,mark_scope)
      SELECT plan.user_id,id,mode,event_id,'direction'
      FROM jsonb_to_recordset(events) AS e(event_id uuid,id uuid,mode text)
      ON CONFLICT DO NOTHING;
  ELSE
    UPDATE public.user_card_known_marks k SET cleared_at=private.training_reference_now_v1(),undo_event_id=e.event_id
    FROM jsonb_to_recordset(events) AS e(event_id uuid,id uuid,mode text)
    JOIN jsonb_to_recordset(changes) AS c(id uuid,mode text,mark_id uuid,mark_rev uuid)
      ON c.id=e.id AND c.mode=e.mode
    WHERE k.user_id=plan.user_id AND k.entry_id=e.id AND k.card_type_id=e.mode
      AND k.id=c.mark_id AND k.revision=c.mark_rev AND k.cleared_at IS NULL;
  END IF;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>jsonb_array_length(changes) THEN RAISE EXCEPTION 'selection_changed' USING ERRCODE='40001'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'mode',c.mode,'rev',s.state_revision,
    'mark_id',k.id,'mark_rev',k.revision,'generation',CASE WHEN s.state_revision IS NULL THEN
      (SELECT count(*) FROM public.user_card_known_marks h WHERE h.user_id=plan.user_id
        AND h.entry_id=c.id AND h.card_type_id=c.mode) END)),'[]'::jsonb) INTO post_image
  FROM jsonb_to_recordset(changes) AS c(id uuid,mode text)
  LEFT JOIN public.user_card_status s ON s.user_id=plan.user_id AND s.entry_id=c.id AND s.card_type_id=c.mode
  LEFT JOIN public.user_card_known_marks k ON k.user_id=plan.user_id AND k.entry_id=c.id
    AND k.card_type_id=c.mode AND k.cleared_at IS NULL;
  RETURN post_image;
END;
$$;

CREATE FUNCTION public.prepare_words_known_as_principal_v1(
  p_user_id uuid,p_groups uuid[],p_query text,p_language text,p_dictionaries uuid[],p_filters jsonb,
  p_material jsonb,p_all boolean,p_category text,p_action text,p_directions text[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  plan private.words_known_plans%rowtype;
  decisions jsonb;
BEGIN
  PERFORM private.words_known_principal_v1(p_user_id);
  IF p_groups IS NULL OR cardinality(p_groups)>200 OR p_all IS NULL OR (NOT p_all AND cardinality(p_groups)=0)
    OR cardinality(p_groups)<>(SELECT count(DISTINCT g) FROM unnest(p_groups) g)
    OR p_query IS NULL OR length(p_query)>200 OR p_language IS NULL OR length(p_language)>35
    OR p_language !~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$'
    OR p_category IS NULL OR p_category NOT IN ('browse','headwords') OR (p_category='headwords' AND btrim(p_query)='')
    OR p_action IS NULL OR p_action NOT IN ('mark','remove')
    OR p_directions IS NULL OR cardinality(p_directions) NOT BETWEEN 1 AND 2
    OR cardinality(p_directions)<>(SELECT count(DISTINCT d) FROM unnest(p_directions) d)
    OR NOT p_directions<@ARRAY['word-to-definition','definition-to-word']::text[]
    OR cardinality(p_dictionaries)>100 OR array_position(p_dictionaries,NULL) IS NOT NULL
    OR jsonb_typeof(p_filters) IS DISTINCT FROM 'object'
    OR p_filters-ARRAY['parts','article','sort','vocabulary']<>'{}'::jsonb
    OR NOT private.valid_vocabulary_selection_v1(p_filters->'vocabulary')
    OR (p_material IS NOT NULL AND (p_dictionaries IS NOT NULL OR (p_material->>'id')::uuid IS NULL
      OR coalesce(p_material->>'kind','') NOT IN ('collection','label')
      OR (p_material->>'kind'='collection' AND coalesce(p_material->>'collectionType','') NOT IN ('user','curated')))) THEN
    RAISE EXCEPTION 'invalid_selection' USING ERRCODE='22023';
  END IF;
  plan.user_id:=p_user_id; plan.groups:=p_groups; plan.query:=p_query; plan.language:=p_language;
  plan.dictionaries:=p_dictionaries; plan.filters:=p_filters; plan.material:=p_material; plan.select_all:=p_all;
  plan.category:=p_category; plan.action:=p_action; plan.directions:=p_directions;
  IF NOT EXISTS (SELECT FROM public.training_scenarios WHERE id='understanding' AND graduation_threshold IS NOT NULL) THEN
    RAISE EXCEPTION 'selection_unavailable' USING ERRCODE='22023';
  END IF;
  plan.members:=private.words_known_members_v1(plan);
  decisions:=private.words_known_decisions_v1(plan,false);
  PERFORM pg_advisory_xact_lock(hashtextextended('words-known-plans:'||p_user_id::text,0));
  -- Also retire abandoned search text for learners who never come back.
  -- Bound the work and leave any in-flight reconciliation alone.
  WITH expired AS (
    SELECT id FROM private.words_known_plans WHERE expires_at<now()
    ORDER BY expires_at,id LIMIT 100 FOR UPDATE SKIP LOCKED
  )
  DELETE FROM private.words_known_plans p USING expired x WHERE p.id=x.id;
  IF (SELECT count(*) FROM private.words_known_plans
      WHERE user_id=p_user_id AND receipt IS NULL AND expires_at>=now())>=100 THEN
    RAISE EXCEPTION 'selection_unavailable' USING ERRCODE='22023';
  END IF;
  INSERT INTO private.words_known_plans(user_id,groups,query,language,dictionaries,filters,material,select_all,
    category,action,directions,members,state_digest)
  VALUES(p_user_id,p_groups,p_query,p_language,p_dictionaries,p_filters,p_material,p_all,p_category,
    p_action,p_directions,plan.members,decode(decisions->>'digest','hex')) RETURNING id INTO plan.id;
  RETURN jsonb_build_object('status','preview','planId',plan.id) || (decisions->'counts');
END;
$$;

CREATE FUNCTION public.read_words_known_as_principal_v1(p_user_id uuid,p_plan_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  plan private.words_known_plans%rowtype;
BEGIN
  PERFORM private.words_known_principal_v1(p_user_id);
  SELECT * INTO plan FROM private.words_known_plans WHERE id=p_plan_id AND user_id=p_user_id;
  RETURN coalesce(plan.receipt,jsonb_build_object('planId',p_plan_id,'status',
    CASE WHEN plan.id IS NULL THEN 'unknown' WHEN plan.expires_at<now() THEN 'expired' ELSE 'pending' END));
END;
$$;

CREATE FUNCTION private.apply_words_known_v1(learner uuid,plan_id uuid,undo boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  plan private.words_known_plans%rowtype;
  ids uuid[];
  author uuid;
  decisions jsonb;
  changed jsonb;
  answer jsonb;
BEGIN
  PERFORM private.words_known_principal_v1(learner);
  SELECT * INTO plan FROM private.words_known_plans WHERE id=plan_id AND user_id=learner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'plan_unavailable' USING ERRCODE='42501'; END IF;
  IF plan.receipt IS NOT NULL AND (NOT undo OR plan.receipt->>'status'='undone') THEN RETURN plan.receipt; END IF;
  IF plan.expires_at<now() OR (undo AND plan.receipt IS NULL) THEN
    RAISE EXCEPTION 'selection_changed' USING ERRCODE='40001';
  END IF;

  -- Serialize with session issue, consumption and ordinary Library actions.
  -- Recheck origin and target rights after acquiring author admission locks.
  PERFORM pg_advisory_xact_lock(hashtext('training-active-run:'||learner::text));
  SELECT array_agg(DISTINCT id ORDER BY id) INTO ids
  FROM jsonb_to_recordset(plan.members) AS m(original uuid,schedule uuid)
  CROSS JOIN LATERAL unnest(ARRAY[m.original,m.schedule]) id;
  FOREACH author IN ARRAY private.words_bulk_cohort_v1(learner,
      private.words_bulk_material_sources_v1(learner,plan.material),ids) LOOP
    IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('collection-author-scope:'||author::text,0)) THEN
      RAISE EXCEPTION 'selection_changed' USING ERRCODE='40001';
    END IF;
  END LOOP;
  PERFORM FROM public.user_settings WHERE user_id=learner FOR SHARE NOWAIT;
  PERFORM FROM public.training_scenarios WHERE id='understanding' AND graduation_threshold IS NOT NULL FOR SHARE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'selection_unavailable' USING ERRCODE='22023'; END IF;
  PERFORM FROM public.word_entries WHERE id=ANY(ids) ORDER BY id FOR SHARE NOWAIT;
  PERFORM FROM public.dictionaries WHERE id IN (SELECT dictionary_id FROM public.word_entries WHERE id=ANY(ids))
    ORDER BY id FOR SHARE NOWAIT;
  PERFORM FROM private.training_links WHERE user_id=learner AND (source_entry_id=ANY(ids) OR target_entry_id=ANY(ids))
    ORDER BY source_entry_id FOR SHARE NOWAIT;
  -- A new direction may have no row to lock. Use the same entry fence as
  -- single-card enrollment so an overlapping start cannot change its status.
  IF EXISTS (SELECT FROM (SELECT DISTINCT (m->>'schedule')::uuid AS id FROM jsonb_array_elements(plan.members) m) x
      WHERE NOT pg_try_advisory_xact_lock(hashtext('shared-meaning-known:'||learner::text||':'||x.id::text))) THEN
    RAISE EXCEPTION 'selection_changed' USING ERRCODE='40001';
  END IF;
  PERFORM FROM public.user_card_status WHERE user_id=learner AND entry_id=ANY(ids)
    AND card_type_id IN ('word-to-definition','definition-to-word') ORDER BY entry_id,card_type_id FOR UPDATE NOWAIT;
  PERFORM FROM public.user_card_known_marks WHERE user_id=learner AND entry_id=ANY(ids) AND cleared_at IS NULL
    ORDER BY entry_id,card_type_id FOR UPDATE NOWAIT;

  IF NOT undo THEN
    IF private.words_known_members_v1(plan) IS DISTINCT FROM plan.members THEN
      RAISE EXCEPTION 'selection_changed' USING ERRCODE='40001';
    END IF;
  ELSE
    -- A Remaining filter can be empty because of this very operation.
    -- Undo addresses the original schedules directly, never today's search.
    IF EXISTS (
      SELECT FROM jsonb_to_recordset(plan.members) AS m(original uuid,schedule uuid,run_id uuid)
      LEFT JOIN private.training_links l ON l.user_id=learner AND l.source_entry_id=m.original
      WHERE NOT private.entry_access_v1(learner,m.original,'train')
        OR NOT private.entry_access_v1(learner,m.schedule,'train')
        OR private.learning_entry_v1(learner,m.original) IS DISTINCT FROM m.schedule
        OR l.run_id IS DISTINCT FROM m.run_id
    ) THEN RAISE EXCEPTION 'entry_not_accessible' USING ERRCODE='42501'; END IF;
  END IF;
  decisions:=private.words_known_decisions_v1(plan,undo);
  IF NOT undo AND decode(decisions->>'digest','hex') IS DISTINCT FROM plan.state_digest THEN
    RAISE EXCEPTION 'selection_changed' USING ERRCODE='40001';
  END IF;
  changed:=private.write_words_known_v1(plan,decisions->'changes',undo);
  answer:=jsonb_build_object('planId',plan.id,'status',CASE WHEN undo THEN 'undone' ELSE 'committed' END)
    || ((decisions->'counts')-'knownInDirection');
  -- A committed plan needs identities for Undo, never the learner's search text.
  UPDATE private.words_known_plans SET receipt=answer,post_image=CASE WHEN NOT undo THEN changed END,
    query='',filters='{}',material=NULL,groups='{}',dictionaries=NULL,
    members=CASE WHEN undo THEN '[]'::jsonb ELSE members END,
    expires_at=now()+interval '24 hours' WHERE id=plan.id;
  RETURN answer;
EXCEPTION WHEN lock_not_available THEN RAISE EXCEPTION 'selection_changed' USING ERRCODE='40001';
END;
$$;
CREATE FUNCTION public.confirm_words_known_as_principal_v1(p_user_id uuid,p_plan_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT private.apply_words_known_v1(p_user_id,p_plan_id,false)
$$;
CREATE FUNCTION public.undo_words_known_as_principal_v1(p_user_id uuid,p_plan_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT private.apply_words_known_v1(p_user_id,p_plan_id,true)
$$;
REVOKE ALL ON FUNCTION private.words_known_principal_v1(uuid),private.words_known_members_v1(private.words_known_plans),
  private.words_known_decisions_v1(private.words_known_plans,boolean),private.words_known_bulk_event_v1(uuid),
  private.write_words_known_v1(private.words_known_plans,jsonb,boolean),private.apply_words_known_v1(uuid,uuid,boolean),
  public.prepare_words_known_as_principal_v1(uuid,uuid[],text,text,uuid[],jsonb,jsonb,boolean,text,text,text[]),
  public.read_words_known_as_principal_v1(uuid,uuid),public.confirm_words_known_as_principal_v1(uuid,uuid),
  public.undo_words_known_as_principal_v1(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;
GRANT EXECUTE ON FUNCTION
  public.prepare_words_known_as_principal_v1(uuid,uuid[],text,text,uuid[],jsonb,jsonb,boolean,text,text,text[]),
  public.read_words_known_as_principal_v1(uuid,uuid),public.confirm_words_known_as_principal_v1(uuid,uuid),
  public.undo_words_known_as_principal_v1(uuid,uuid) TO service_role;
-- New ordinary cards normally begin with recognition. While that direction
-- is manually known, offer an untracked recall card instead. Do not enroll
-- either direction merely to make it eligible. Keep the same gate in the
-- session planner and availability reader, including reverse-only recipes.
DO $recall$
DECLARE
  routine regprocedure;
  body text;
  anchor constant text := $old$intrinsic_source <> 'new'$old$;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'private.training_scheduler_candidates_v2(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
    'private.training_recipe_eligible_cards_v1(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure
  ] LOOP
    body:=pg_get_functiondef(routine);
    IF cardinality(string_to_array(body,anchor))<>2 THEN
      RAISE EXCEPTION 'Unexpected new-card eligibility rule in %',routine;
    END IF;
    EXECUTE replace(body,anchor,anchor || $new$
      OR (card_type_id='definition-to-word' AND NOT has_status AND cards.entry_id IN (
        SELECT k.entry_id FROM public.user_card_known_marks k
        WHERE k.user_id=p_user_id AND k.card_type_id='word-to-definition' AND k.cleared_at IS NULL
      ))$new$);
  END LOOP;
END;
$recall$;

NOTIFY pgrst,'reload schema';
COMMIT;
