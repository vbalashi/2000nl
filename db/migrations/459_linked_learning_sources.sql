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
        p_entry_id:=requested_entry;
        SELECT run_id INTO linked_run FROM private.training_links WHERE user_id=p_user_id AND use_in_collections
          AND (source_entry_id=p_entry_id OR target_entry_id=p_entry_id);
        IF FOUND THEN
        IF NOT private.entry_access_v1(p_user_id,p_entry_id,'train') THEN
          RAISE EXCEPTION 'entry_not_accessible' USING ERRCODE='42501';
        END IF;
        p_entry_id:=private.learning_entry_v1(p_user_id,p_entry_id);
        END IF;
      ELSE
        p_entry_id:=requested_entry;
      END IF;
    END IF;
    $write$||marker);
  body:=replace(body,'IF v_response->>''status''=''accepted'' THEN',$record$
    IF linked_run IS NOT NULL AND p_action_id IN ('start-learning','review-card','mark-known') THEN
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
COMMIT;
