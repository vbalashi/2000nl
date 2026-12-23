BEGIN;
-- Explicitly approved aliases retain their place in the learner's source list.
-- Existing transfer-only links keep their original behavior until promoted.
ALTER TABLE private.training_links ADD COLUMN use_in_collections boolean NOT NULL DEFAULT false;

-- Resolve only after source access has been established. Never make a link
-- itself an entitlement. The status reader still checks the requested article.
CREATE FUNCTION private.learning_entry_v1(p_user uuid,p_entry uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN l.source_entry_id IS NULL THEN p_entry
    WHEN private.entry_access_v1(p_user,l.target_entry_id,'train') THEN l.target_entry_id
    ELSE NULL END
  FROM (SELECT 1) singleton
  LEFT JOIN private.training_links l ON l.user_id=p_user AND l.source_entry_id=p_entry
    AND l.use_in_collections
$$;
REVOKE ALL ON FUNCTION private.learning_entry_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Library reads retain the requested article identity, including its headword.
DO $states$
DECLARE
  body text:=pg_get_functiondef('public.get_platform_v2_card_states_for_entries(uuid,uuid[],text[])'::regprocedure);
  marker text:='SELECT DISTINCT requested.entry_id';
BEGIN
  IF cardinality(string_to_array(body,marker))<>3 OR
     cardinality(string_to_array(body,'entry_id = requested.entry_id'))<>5 THEN
    RAISE EXCEPTION 'Unexpected state projection';
  END IF;
  body:=replace(body,'entry_id = requested.entry_id','entry_id = requested.learning_id');
  body:=replace(body,marker||', card_choice',marker||', requested.learning_id, card_choice');
  body:=replace(body,marker||E'\n',marker||E', private.learning_entry_v1(p_user_id,requested.entry_id) learning_id\n');
  EXECUTE body;
END
$states$;

-- Both the planner and the availability counter select by original article,
-- then deduplicate by schedule before joining FSRS and Known state.
DO $scope$
DECLARE
  routine regprocedure;
  body text;
  marker text:='  ), matched AS (';
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'private.training_scheduler_candidates_v2(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
    'private.training_recipe_eligible_cards_v1(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure
  ] LOOP
    body:=pg_get_functiondef(routine);
    IF cardinality(string_to_array(body,marker))<>2 OR
       cardinality(string_to_array(body,'), scope AS MATERIALIZED ('))<>2 OR
       cardinality(string_to_array(body,'material.id NOT IN (SELECT id FROM reference_only_ids)'))<>3 THEN
      RAISE EXCEPTION 'Unexpected scope for %',routine;
    END IF;
    body:=replace(body,'), scope AS MATERIALIZED (','), selected_articles AS MATERIALIZED (');
    IF cardinality(string_to_array(body,'SELECT l.source_entry_id AS id FROM private.training_links l WHERE l.user_id=p_user_id'))<>2 THEN
      RAISE EXCEPTION 'Unexpected linked source exclusion for %',routine;
    END IF;
    body:=replace(body,'SELECT l.source_entry_id AS id FROM private.training_links l WHERE l.user_id=p_user_id',
      'SELECT l.source_entry_id AS id FROM private.training_links l WHERE l.user_id=p_user_id AND NOT l.use_in_collections');
    EXECUTE replace(body,marker,$new$
  ), scope AS MATERIALIZED (
    SELECT DISTINCT coalesce(link.target_entry_id,a.id) id
    FROM selected_articles a
    LEFT JOIN private.training_links link ON link.user_id=p_user_id AND link.source_entry_id=a.id
    LEFT JOIN private.active_word_entries dst ON dst.id=link.target_entry_id
    CROSS JOIN filter_values f
    WHERE link.source_entry_id IS NULL OR (
      link.use_in_collections AND dst.id IS NOT NULL AND NOT (dst.id=ANY(f.excluded_entries))
      AND dst.dictionary_id IN (SELECT id FROM readable_dictionaries)
      AND private.training_material_entry_selected_v1(dst.language_code,dst.dictionary_id,f.filter_data)
      AND dst.id NOT IN (SELECT id FROM reference_only_ids)
      AND ((SELECT collection FROM free_plan) IS NULL OR dst.id IN (
        SELECT entry_id FROM private.free_training_entries_v2(p_user_id,(SELECT collection FROM free_plan))))
    )
  ), matched AS ($new$);
  END LOOP;
END
$scope$;

DO $catalog$
DECLARE routine regprocedure; body text;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'private.training_collection_catalog_cohort_v1(uuid,text,text,uuid,text,integer,uuid[])'::regprocedure,
    'private.training_collection_catalog_cohort_v2(uuid,text,text,uuid,text,integer,uuid[],text)'::regprocedure
  ] LOOP
    body:=pg_get_functiondef(routine);
    IF position('count(*) FILTER' IN body)=0 OR position('entry.id NOT IN (SELECT source_entry_id' IN body)=0 THEN
      RAISE EXCEPTION 'Unexpected collection catalog';
    END IF;
    body:=replace(body,'entry.id NOT IN (SELECT source_entry_id FROM private.training_links WHERE user_id=p_user_id)',
      'entry.id NOT IN (SELECT source_entry_id FROM private.training_links WHERE user_id=p_user_id AND NOT use_in_collections)');
    body:=replace(body,'FROM members member LEFT JOIN dictionaries',
      'FROM members member LEFT JOIN private.training_links link ON link.user_id=p_user_id AND link.source_entry_id=member.id
       LEFT JOIN dictionaries');
    body:=replace(body,'count(*) FILTER','count(DISTINCT coalesce(link.target_entry_id,member.id)) FILTER');
    EXECUTE replace(body,'WHERE ((SELECT collection FROM free_plan)',
      'WHERE (link.target_entry_id IS NULL OR private.entry_access_v1(p_user_id,link.target_entry_id,''train''))
       AND ((SELECT collection FROM free_plan)');
  END LOOP;
  -- Keep lists made entirely of aliases visible in the source picker.
  body:=pg_get_functiondef('public.training_source_keys_v1(text)'::regprocedure);
  IF position('FROM private.training_links WHERE user_id=(SELECT id FROM actor)' IN body)=0 THEN
    RAISE EXCEPTION 'Unexpected source picker';
  END IF;
  EXECUTE replace(body,'FROM private.training_links WHERE user_id=(SELECT id FROM actor)',
    'FROM private.training_links WHERE user_id=(SELECT id FROM actor) AND NOT use_in_collections');
END
$catalog$;

-- Called after receipt lookup and the learner's active-run lock. A new
-- action requires current training access to both the requested article
-- and its schedule. Direct target actions do not require the other edition.
CREATE FUNCTION private.lock_linked_learning_v1(p_user uuid,p_entry uuid)
RETURNS TABLE(linked_run uuid,learning_id uuid)
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  BEGIN
    SELECT l.run_id,l.target_entry_id INTO STRICT linked_run,learning_id
    FROM private.training_links l WHERE l.user_id=p_user AND l.use_in_collections
      AND p_entry IN (l.source_entry_id,l.target_entry_id) FOR SHARE;
  EXCEPTION WHEN no_data_found THEN
    RETURN QUERY SELECT NULL::uuid,p_entry;
    RETURN;
  END;
  IF learning_id<>p_entry THEN
    PERFORM private.lock_shared_learning_source_v1(p_user,learning_id);
  END IF;
  IF NOT private.entry_access_v1(p_user,p_entry,'train')
     OR (learning_id<>p_entry AND NOT private.entry_access_v1(p_user,learning_id,'train')) THEN
    RAISE EXCEPTION 'entry_not_accessible' USING ERRCODE='42501';
  END IF;
  RETURN NEXT;
END
$$;
REVOKE ALL ON FUNCTION private.lock_linked_learning_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Only the trusted first-party Library overload has an explicit NULL session.
-- Keep the existing revision, retry, and session locks around the canonical write.
DO $library$
DECLARE
  body text:=pg_get_functiondef('public.perform_platform_v2_card_action_as_principal(uuid,text,uuid,text,text,uuid,text,text,uuid,jsonb,text,text,uuid)'::regprocedure);
  marker text:='v_response := private.perform_platform_v2_card_action_non_session_latch_v1(';
BEGIN
  IF cardinality(string_to_array(body,marker))<>2 OR cardinality(string_to_array(body,'RETURN private.record_training_link_answer_v1('))<>3 THEN
    RAISE EXCEPTION 'Unexpected Library action boundary';
  END IF;
  body:=replace(body,'v_response jsonb;', 'v_response jsonb; requested_entry uuid:=p_entry_id; linked_run uuid;');
  body:=replace(body,marker,$write$
    IF p_auth_kind='first_party' AND p_card_type_id IN ('word-to-definition','definition-to-word') THEN
      SELECT a.run_id,a.target_entry_id INTO linked_run,p_entry_id
        FROM public.platform_v2_action_receipts r
        JOIN private.training_link_presentations a ON a.event_id=r.event_id AND a.user_id=r.user_id
        WHERE r.user_id=p_user_id AND r.client_event_id=p_client_event_id;
      IF FOUND THEN
        IF NOT EXISTS (SELECT FROM private.training_link_presentations a
          JOIN public.platform_v2_action_receipts r ON r.event_id=a.event_id AND r.user_id=a.user_id
          WHERE r.user_id=p_user_id AND r.client_event_id=p_client_event_id
            AND a.displayed_entry_id=requested_entry) THEN
          RAISE EXCEPTION 'platform_action_idempotency_conflict';
        END IF;
      ELSIF NOT EXISTS (SELECT FROM public.platform_v2_action_receipts
          WHERE user_id=p_user_id AND client_event_id=p_client_event_id) THEN
        SELECT resolved.linked_run,resolved.learning_id INTO STRICT linked_run,p_entry_id
          FROM private.lock_linked_learning_v1(p_user_id,requested_entry) resolved;
      ELSE
        p_entry_id:=requested_entry;
      END IF;
    END IF;
    $write$||marker);
  body:=replace(body,'IF v_response->>''status''=''accepted'' THEN',$record$
    IF linked_run IS NOT NULL AND p_action_id IN ('start-learning','review-card','mark-known','undo-known') THEN
      IF v_response->>'status'='accepted' THEN
        INSERT INTO private.training_link_presentations(event_id,user_id,target_entry_id,card_type_id,run_id,displayed_entry_id)
          VALUES((v_response->>'eventId')::uuid,p_user_id,p_entry_id,p_card_type_id,linked_run,requested_entry);
      ELSIF EXISTS(SELECT FROM private.training_link_presentations
        WHERE event_id=(v_response->>'eventId')::uuid AND displayed_entry_id<>requested_entry) THEN
        RAISE EXCEPTION 'platform_action_idempotency_conflict';
      END IF;
    END IF;
    IF v_response->>'status'='accepted' THEN$record$);
  EXECUTE replace(body,'RETURN private.record_training_link_answer_v1(',
    'IF linked_run IS NOT NULL THEN RETURN v_response; END IF;
     RETURN private.record_training_link_answer_v1(');
END
$library$;

-- Undo receipts need the requested article for retries, but undo is not an
-- answer. Neither the withdrawn mark nor its undo changes the next display.
CREATE OR REPLACE FUNCTION private.training_link_last_display_v1(
  p_user_id uuid,p_entry_id uuid,p_card_type_id text,p_run_id uuid
) RETURNS uuid LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT a.displayed_entry_id FROM private.training_link_presentations a
  JOIN public.user_card_action_events e ON e.id=a.event_id
  WHERE a.user_id=p_user_id AND a.target_entry_id=p_entry_id
    AND a.card_type_id=p_card_type_id AND a.run_id=p_run_id
    AND e.action<>'undo-known'
    AND NOT EXISTS (
      SELECT FROM public.user_card_known_marks m
      WHERE m.mark_event_id=a.event_id AND m.undo_event_id IS NOT NULL
    )
  ORDER BY a.ordinal DESC LIMIT 1
$$;

-- Resume is a separate Library mutation. Bind the receipt and optimistic
-- revision to the requested article, and change only the shared schedule.
CREATE OR REPLACE FUNCTION public.resume_meaning_learning_as_principal_v1(
  p_user_id uuid,p_entry_id uuid,p_expected_revision text,p_client_event_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp AS $$
DECLARE
  role text:=COALESCE(NULLIF(current_setting('request.jwt.claim.role',true),''),
    (NULLIF(current_setting('request.jwt.claims',true),'')::jsonb)->>'role');
  previous private.meaning_resume_events%rowtype;
  hash text;
  progress jsonb;
  known record;
  response jsonb;
  learning_id uuid;
BEGIN
  IF role IS DISTINCT FROM 'service_role' OR p_user_id IS NULL THEN RAISE EXCEPTION 'unauthorized'; END IF;
  IF p_client_event_id IS NULL OR p_entry_id IS NULL OR p_expected_revision IS NULL THEN
    RAISE EXCEPTION 'invalid_meaning_resume';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',p_user_id::text,true);
  hash:=encode(digest(jsonb_build_object('entryId',p_entry_id,'revision',p_expected_revision)::text,'sha256'),'hex');
  PERFORM pg_advisory_xact_lock(hashtext('meaning-resume:'||p_user_id::text||':'||p_client_event_id::text));
  SELECT * INTO previous FROM private.meaning_resume_events WHERE user_id=p_user_id AND client_event_id=p_client_event_id;
  IF FOUND THEN
    IF previous.request_hash<>hash THEN RAISE EXCEPTION 'meaning_resume_idempotency_conflict'; END IF;
    RETURN previous.response || jsonb_build_object('status','duplicate');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('training-active-run:'||p_user_id::text));
  PERFORM private.lock_shared_learning_source_v1(p_user_id,p_entry_id);
  SELECT resolved.learning_id INTO STRICT learning_id
    FROM private.lock_linked_learning_v1(p_user_id,p_entry_id) resolved;
  PERFORM pg_advisory_xact_lock(hashtext('training-headword:'||p_user_id::text||':'||private.training_headword_group_v1(p_entry_id)::text));
  IF learning_id<>p_entry_id THEN
    PERFORM pg_advisory_xact_lock(hashtext('training-headword:'||p_user_id::text||':'||private.training_headword_group_v1(learning_id)::text));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('shared-meaning-known:'||p_user_id::text||':'||learning_id::text));
  progress:=public.get_meaning_learning_progress_v1(p_entry_id);
  IF progress->>'revision' IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'meaning_progress_conflict'; END IF;
  IF progress->>'exclusionId' IS NOT NULL THEN
    PERFORM public.perform_training_headword_exclusion_as_principal_v1(p_user_id,'restore-headword',gen_random_uuid(),
      p_entry_id,NULL,(progress->>'exclusionId')::uuid,NULL);
  END IF;
  FOR known IN SELECT k.* FROM public.user_card_known_marks k
    WHERE k.user_id=p_user_id AND k.entry_id=learning_id
      AND k.card_type_id IN ('word-to-definition','definition-to-word') AND k.cleared_at IS NULL
    ORDER BY k.card_type_id LOOP
    -- A historical paired mark may have cleared this sibling already.
    IF EXISTS(SELECT FROM public.user_card_known_marks WHERE id=known.id AND cleared_at IS NULL) THEN
      PERFORM public.perform_platform_v2_card_action_as_principal(p_user_id,'undo-known',p_entry_id,known.card_type_id,
        (SELECT state_revision::text FROM public.user_card_status
          WHERE user_id=p_user_id AND entry_id=learning_id AND card_type_id=known.card_type_id),
        known.id,known.revision::text,NULL,gen_random_uuid(),NULL,'first_party',NULL,NULL::uuid);
    END IF;
  END LOOP;
  PERFORM private.enroll_familiar_meaning_directions_v1(p_user_id,learning_id);
  response:=jsonb_build_object('status','accepted','clientEventId',p_client_event_id,'progress',
    public.get_meaning_learning_progress_v1(p_entry_id));
  INSERT INTO private.meaning_resume_events(user_id,client_event_id,entry_id,request_hash,response)
    VALUES(p_user_id,p_client_event_id,p_entry_id,hash,response);
  RETURN response;
END;
$$;

-- Older progress counters must count the same distinct schedules as the planner.
DO $counts$
DECLARE r regprocedure; body text; parts text[];
BEGIN
  FOREACH r IN ARRAY ARRAY[
    'public.get_training_stats(uuid,text[],uuid,text)'::regprocedure,
    'public.get_scenario_stats(uuid,text,uuid,text)'::regprocedure
  ] LOOP
    body:=pg_get_functiondef(r);
    IF position('SELECT w.id' IN body)=0 THEN RAISE EXCEPTION 'Unexpected stats scope'; END IF;
    body:=replace(body,'WITH accessible_entries AS (',
      'WITH readable_dictionaries_459 AS MATERIALIZED (SELECT id FROM public.dictionaries WHERE can_access_dictionary(p_user_id,id,''read'')), accessible_entries AS MATERIALIZED (');
    body:=replace(body,'can_access_dictionary(p_user_id, w.dictionary_id, ''read'')',
      'w.dictionary_id IN (SELECT id FROM readable_dictionaries_459)');
    parts:=string_to_array(body,'WITH readable_dictionaries_459 AS MATERIALIZED');
    IF r='public.get_training_stats(uuid,text[],uuid,text)'::regprocedure THEN
      IF cardinality(parts)<>4 THEN RAISE EXCEPTION 'Unexpected training stats scopes'; END IF;
      parts[4]:=replace(parts[4],
        'WHERE (w.dictionary_id IS NULL OR w.dictionary_id IN (SELECT id FROM readable_dictionaries_459))',
        'WHERE NOT EXISTS (SELECT FROM private.training_links l WHERE l.user_id=p_user_id AND l.source_entry_id=w.id AND l.use_in_collections AND (w.archived_at IS NOT NULL OR private.dictionary_entry_reference_only_v1(w.management_kind,w.raw))) AND (w.dictionary_id IS NULL OR w.dictionary_id IN (SELECT id FROM readable_dictionaries_459))');
      parts[3]:=replace(parts[3],
        'WHERE (w.dictionary_id IS NULL OR w.dictionary_id IN (SELECT id FROM readable_dictionaries_459))',
        'WHERE NOT EXISTS (SELECT FROM private.training_links l WHERE l.user_id=p_user_id AND l.source_entry_id=w.id AND l.use_in_collections AND (w.archived_at IS NOT NULL OR private.dictionary_entry_reference_only_v1(w.management_kind,w.raw))) AND (w.dictionary_id IS NULL OR w.dictionary_id IN (SELECT id FROM readable_dictionaries_459))');
    ELSE
      IF cardinality(parts)<>2 THEN RAISE EXCEPTION 'Unexpected scenario stats scope'; END IF;
      parts[2]:=replace(parts[2],
        'WHERE (w.dictionary_id IS NULL OR w.dictionary_id IN (SELECT id FROM readable_dictionaries_459))',
        'WHERE NOT EXISTS (SELECT FROM private.training_links l WHERE l.user_id=p_user_id AND l.source_entry_id=w.id AND l.use_in_collections AND (w.archived_at IS NOT NULL OR private.dictionary_entry_reference_only_v1(w.management_kind,w.raw))) AND (w.dictionary_id IS NULL OR w.dictionary_id IN (SELECT id FROM readable_dictionaries_459))');
    END IF;
    body:=array_to_string(parts,'WITH readable_dictionaries_459 AS MATERIALIZED');
    body:=replace(body,'SELECT w.id', 'SELECT DISTINCT private.learning_entry_v1(p_user_id,w.id) AS id');
    body:=replace(body,'GROUP BY ae.id', 'WHERE ae.id IS NOT NULL GROUP BY ae.id');
    EXECUTE replace(body,'AND w.id NOT IN (SELECT source_entry_id FROM private.training_links WHERE user_id=p_user_id)',
      'AND w.id NOT IN (SELECT source_entry_id FROM private.training_links WHERE user_id=p_user_id AND NOT use_in_collections)');
  END LOOP;
  body:=pg_get_functiondef('private.training_local_daily_stats_v1(uuid,text[],uuid,text,text)'::regprocedure);
  IF position('SELECT id, archived_at FROM scoped_entries' IN body)=0 THEN RAISE EXCEPTION 'Unexpected daily scope'; END IF;
  body:=replace(body,'SELECT w.id, w.dictionary_id, w.archived_at',
    'SELECT w.id, w.dictionary_id, w.archived_at, NOT EXISTS (SELECT FROM private.training_links l WHERE l.user_id=p_user_id AND l.source_entry_id=w.id AND l.use_in_collections AND (w.archived_at IS NOT NULL OR private.dictionary_entry_reference_only_v1(w.management_kind,w.raw))) AS trainable');
  body:=replace(body,'SELECT id, archived_at FROM scoped_entries',
    'SELECT private.learning_entry_v1(p_user_id,id) AS id, CASE WHEN bool_or(archived_at IS NULL) THEN NULL ELSE max(archived_at) END AS archived_at, bool_or(trainable) AS trainable FROM scoped_entries');
  body:=replace(body,'FROM accessible_entries WHERE archived_at IS NULL AND id NOT IN',
    'FROM accessible_entries WHERE archived_at IS NULL AND trainable AND id NOT IN');
  body:=replace(body,'JOIN accessible_entries entry ON entry.id = status.entry_id',
    'JOIN accessible_entries entry ON entry.id = status.entry_id AND entry.trainable');
  body:=replace(body,'JOIN accessible_entries accessible ON accessible.id = s.entry_id',
    'JOIN accessible_entries accessible ON accessible.id = s.entry_id AND accessible.trainable');
  EXECUTE replace(body,'WHERE dictionary_id IS NULL OR dictionary_id IN (SELECT dictionary_id FROM readable_dictionaries)',
    'WHERE dictionary_id IS NULL OR dictionary_id IN (SELECT dictionary_id FROM readable_dictionaries) GROUP BY private.learning_entry_v1(p_user_id,id)');
END
$counts$;

-- Match both editions against the same active, trainable inventory. Batch
-- dictionary and Free checks once per request, including for large collections.
CREATE FUNCTION private.progress_links_v1(learner uuid, lang text, disabled jsonb)
RETURNS TABLE(src uuid,dst uuid)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  WITH links AS MATERIALIZED (
    SELECT source_entry_id, target_entry_id FROM private.training_links
    WHERE user_id=learner AND use_in_collections
  ), plan AS MATERIALIZED (
    SELECT private.free_training_collections_v2(learner) AS starters
  ), readable AS MATERIALIZED (
    SELECT id,kind,owner_user_id FROM public.dictionaries
    WHERE language_code=lang AND NOT (coalesce(disabled,'[]'::jsonb) ? id::text)
      AND (kind='user' OR public.can_access_dictionary(learner,id,'read'))
  ), eligible AS MATERIALIZED (
    SELECT e.id FROM (
      SELECT source_entry_id id FROM links UNION SELECT target_entry_id FROM links
    ) linked JOIN private.active_word_entries e ON e.id=linked.id
    LEFT JOIN readable d ON d.id=e.dictionary_id
    WHERE e.language_code=lang
      AND NOT private.dictionary_entry_reference_only_v1(e.management_kind,e.raw)
      AND NOT private.is_pointer_only_dictionary_entry_v1(e.raw)
      AND (e.dictionary_id IS NULL OR d.kind<>'user' OR d.owner_user_id=learner
        OR (d.kind='user' AND private.can_read_shared_author_entry_v1(learner,e.id)))
      AND ((SELECT starters FROM plan) IS NULL OR e.id IN (
        SELECT entry_id FROM private.free_training_entries_v2(learner,(SELECT starters FROM plan))))
  )
  SELECT source_entry_id,target_entry_id FROM links
  WHERE source_entry_id IN (SELECT id FROM eligible) AND target_entry_id IN (SELECT id FROM eligible)
$$;
REVOKE ALL ON FUNCTION private.progress_links_v1(uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;

DO $progress$
DECLARE
  body text;
  excluded constant text:='NOT IN (SELECT source_entry_id FROM private.training_links WHERE user_id=principal)';
BEGIN
  -- Keep the card-state join on canonical entries only. Resolve each original
  -- membership separately before counting unique schedules within each scope.
  body:=pg_get_functiondef('public.get_training_material_progress_v1(text)'::regprocedure);
  IF cardinality(string_to_array(body,excluded))<>2
    OR cardinality(string_to_array(body,'), members AS ('))<>2
    OR cardinality(string_to_array(body,'), totals AS ('))<>2
    OR cardinality(string_to_array(body,'entries e ON e.id=li.word_id'))<>3 THEN
    RAISE EXCEPTION 'Unexpected material progress memberships';
  END IF;
  EXECUTE split_part(body,'), members AS (',1) || $new$
 ), articles AS MATERIALIZED (
  SELECT id,dictionary_id,id AS schedule FROM entries
  UNION ALL
  SELECT link.src,w.dictionary_id,link.dst
  FROM private.progress_links_v1(principal,p_language_code,v_disabled) link
  JOIN public.word_entries w ON w.id=link.src
  JOIN entries e ON e.id=link.dst
 ), members AS (
  SELECT 'all'::text AS kind,NULL::uuid AS id,NULL::text AS list_type,e.schedule AS entry_id FROM articles e
  UNION SELECT 'dictionary',e.dictionary_id,NULL,e.schedule FROM articles e WHERE e.dictionary_id IS NOT NULL
  UNION SELECT 'collection',li.list_id,'curated',e.schedule
   FROM public.word_list_items li JOIN articles e ON e.id=li.word_id
   JOIN catalog c ON c.id=li.list_id
  UNION SELECT 'collection',li.list_id,'user',e.schedule
   FROM public.user_word_list_items li JOIN public.user_word_lists l ON l.id=li.list_id AND l.user_id=principal
   JOIN articles e ON e.id=li.word_id
 ), totals AS ($new$ || split_part(body,'), totals AS (',2);

  -- Authorize the original membership first. Merge visible lists for the
  -- same schedule, keeping the topic article and using only canonical state.
  body:=pg_get_functiondef('public.get_word_progress_v1(text,uuid[],uuid,uuid)'::regprocedure);
  IF cardinality(string_to_array(body,'e.id '||excluded))<>2
    OR cardinality(string_to_array(body,'), grouped AS MATERIALIZED ('))<>2
    OR cardinality(string_to_array(body,'), candidates AS MATERIALIZED ('))<>2
    OR cardinality(string_to_array(body,'), directions AS ('))<>2
    OR cardinality(string_to_array(body,'entry_id = v.id'))<>3 THEN
    RAISE EXCEPTION 'Unexpected word progress memberships';
  END IF;
  body:=split_part(body,'), grouped AS MATERIALIZED (',1) ||
    '), requested AS (SELECT DISTINCT word_id FROM memberships), candidates AS MATERIALIZED (' ||
    split_part(body,'), candidates AS MATERIALIZED (',2);
  body:=replace(body,'FROM grouped g JOIN private.active_word_entries','FROM requested g JOIN private.active_word_entries');
  body:=replace(body,' AND e.id '||excluded,'');
  body:=replace(body,'), directions AS (',$new$
  ), authorized AS MATERIALIZED (
    SELECT m.*,coalesce(link.dst,m.word_id) AS schedule
    FROM memberships m JOIN visible v ON v.id=m.word_id
    LEFT JOIN private.progress_links_v1(principal,p_language_code,preferences->'disabledDictionaryIds') link
      ON link.src=m.word_id
    WHERE link.dst IS NOT NULL OR m.word_id NOT IN (
      SELECT source_entry_id FROM private.training_links WHERE user_id=principal)
  ), per_list AS (
    SELECT schedule,list_id,name,min(rank) AS rank,max(added_at) AS added_at,
      (array_agg(word_id ORDER BY (word_id=schedule) DESC))[1] AS word_id
    FROM authorized GROUP BY schedule,list_id,name
  ), grouped AS MATERIALIZED (
    SELECT schedule,
      (array_agg(word_id ORDER BY (list_id=p_topic_id) DESC NULLS LAST,(word_id=schedule) DESC))[1] AS word_id,
      array_agg(list_id ORDER BY list_id) AS lists,
      coalesce(jsonb_agg(jsonb_build_object('id',list_id,'name',name) ORDER BY list_id)
        FILTER (WHERE name IS NOT NULL),'[]'::jsonb) AS personal,
      min(rank) FILTER (WHERE list_id=p_topic_id) AS topic_rank,
      max(added_at) FILTER (WHERE list_id=p_topic_id) AS topic_added
    FROM per_list GROUP BY schedule
  ), directions AS ($new$);
  body:=replace(body,'SELECT v.id, mode.card_type_id','SELECT v.word_id AS id, mode.card_type_id');
  body:=replace(body,'FROM visible v CROSS JOIN','FROM grouped v CROSS JOIN');
  EXECUTE replace(body,'entry_id = v.id','entry_id = v.schedule');
END
$progress$;

-- "Mark both directions as known" uses the exclusion RPC. Its immutable
-- request and history retain the article chosen in Library. The conversion
-- owns only the marks it created on the shared schedule (including for Undo).
DO $both_directions$
DECLARE
  body text;
  anchor text;
  replacement text;
BEGIN
  body:=pg_get_functiondef('private.convert_meaning_exclusion_to_known_v1(uuid)'::regprocedure);
  anchor:='FOREACH direction IN ARRAY ARRAY[''word-to-definition'',''definition-to-word''] LOOP';
  IF cardinality(string_to_array(body,anchor))<>2 THEN
    RAISE EXCEPTION 'Unexpected Known conversion boundary';
  END IF;
  -- The original exclusion is already locked and checked. Redirect only
  -- the local row used by the conversion, never the stored exclusion.
  EXECUTE replace(body,anchor,$convert$
    SELECT resolved.learning_id INTO STRICT exclusion.entry_id
      FROM private.lock_linked_learning_v1(exclusion.user_id,exclusion.entry_id) resolved;
    PERFORM pg_advisory_xact_lock(hashtext('training-headword:'||exclusion.user_id::text||':'||
      private.training_headword_group_v1(exclusion.entry_id)::text));
    PERFORM pg_advisory_xact_lock(hashtext('shared-meaning-known:'||exclusion.user_id::text||':'||exclusion.entry_id::text));
    $convert$||anchor);

  body:=pg_get_functiondef('public.perform_training_headword_exclusion_as_principal_v1(uuid,text,uuid,uuid,text,uuid,uuid)'::regprocedure);
  FOR anchor,replacement IN VALUES
    ('PERFORM private.convert_meaning_exclusion_to_known_v1((response->>''exclusionId'')::uuid);',
     $apply$
      PERFORM private.convert_meaning_exclusion_to_known_v1((response->>'exclusionId')::uuid);
      IF p_session_id IS NULL AND response->>'status'='accepted' AND EXISTS (
        SELECT FROM private.training_links l WHERE l.user_id=p_user_id AND l.use_in_collections
          AND p_entry_id IN (l.source_entry_id,l.target_entry_id)
      ) THEN
        UPDATE public.training_sessions s SET external_state_revision=s.external_state_revision+1
        FROM public.training_active_runs a WHERE a.user_id=p_user_id AND a.session_id=s.id
          AND s.user_id=p_user_id AND s.exercise_family='meaning'
          AND s.completed_at IS NULL AND s.superseded_at IS NULL;
      END IF;$apply$),
    ('SELECT * INTO conversion FROM private.meaning_exclusion_known_conversions WHERE exclusion_id=p_exclusion_id AND user_id=p_user_id AND entry_id=p_entry_id;',
     $lookup$
      SELECT c.* INTO conversion FROM private.meaning_exclusion_known_conversions c
      JOIN private.training_headword_exclusions x ON x.id=c.exclusion_id AND x.user_id=c.user_id
      WHERE c.exclusion_id=p_exclusion_id AND c.user_id=p_user_id AND x.entry_id=p_entry_id;$lookup$),
    ('IF conversion.undone_at IS NOT NULL THEN RAISE EXCEPTION ''stale_exclusion_mark''; END IF;',
     $restore$
      IF conversion.undone_at IS NOT NULL OR conversion.entry_id IS DISTINCT FROM (
        SELECT resolved.learning_id FROM private.lock_linked_learning_v1(p_user_id,p_entry_id) resolved
      ) THEN RAISE EXCEPTION 'stale_exclusion_mark'; END IF;
      PERFORM pg_advisory_xact_lock(hashtext('training-headword:'||p_user_id::text||':'||
        private.training_headword_group_v1(conversion.entry_id)::text));
      PERFORM pg_advisory_xact_lock(hashtext('shared-meaning-known:'||p_user_id::text||':'||conversion.entry_id::text));$restore$),
    ('IF mark.cleared_at IS NOT NULL THEN',
     'IF mark.user_id<>p_user_id OR mark.entry_id<>conversion.entry_id OR mark.cleared_at IS NOT NULL THEN'),
    ('''undo-known'',p_entry_id,mark.card_type_id', '''undo-known'',conversion.entry_id,mark.card_type_id'),
    ('entry_id=p_entry_id AND card_type_id=mark.card_type_id',
     'entry_id=conversion.entry_id AND card_type_id=mark.card_type_id')
  LOOP
    IF cardinality(string_to_array(body,anchor))<>2 THEN
      RAISE EXCEPTION 'Unexpected Known exclusion boundary: %',anchor;
    END IF;
    body:=replace(body,anchor,replacement);
  END LOOP;
  EXECUTE body;
END
$both_directions$;
COMMIT;
