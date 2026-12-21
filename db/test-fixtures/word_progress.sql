-- Local read-only regression test for an existing learner with accessible material and a first-party auth session.
-- Run on a verified local database after installing db/migrations/447_progress_catalog.sql, for example:
-- psql -X -v ON_ERROR_STOP=1 -v learner_id="$LOCAL_LEARNER_ID" -v language=nl -f db/test-fixtures/word_progress.sql
-- The role running this test needs permission to inspect private entry access
-- and switch to authenticated. No account, enrollment or progress is created.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
DO $test$
DECLARE
  reader regprocedure := 'public.get_word_progress_v1(text,uuid[],uuid,uuid)'::regprocedure;
  helper regprocedure := 'private.word_progress_direction_v1(boolean,boolean,boolean,numeric,numeric)'::regprocedure;
  threshold numeric;
BEGIN
  IF has_function_privilege('anon', reader, 'EXECUTE')
    OR has_function_privilege('service_role', reader, 'EXECUTE')
    OR NOT has_function_privilege('authenticated', reader, 'EXECUTE')
    OR has_function_privilege('authenticated', helper, 'EXECUTE')
    OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = reader AND prosecdef AND provolatile = 's'
      AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp']) THEN
    RAISE EXCEPTION 'Unexpected progress privileges';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN
    PERFORM public.get_word_progress_v1('nl', '{}');
    RAISE EXCEPTION 'Anonymous principal accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  SELECT graduation_threshold INTO STRICT threshold FROM public.training_scenarios WHERE id = 'understanding';
  -- Manual-only, mixed evidence, hidden/disabled cards, threshold equality,
  -- below threshold, missing stability and the state after clearing a mark.
  IF EXISTS (
    SELECT 1 FROM (VALUES
      (true, NULL, NULL, NULL, 3),
      (true, true, true, threshold, 3),
      (true, true, false, threshold - 1, 3),
      (false, true, false, threshold - 1, 1),
      (false, true, false, threshold, 2),
      (false, true, false, threshold + 1, 2),
      (false, true, false, NULL, 1),
      (false, true, true, threshold, 0),
      (false, false, false, threshold, 0),
      (false, NULL, NULL, NULL, 0)
    ) v(marked, enabled, hidden, stability, expected)
    WHERE private.word_progress_direction_v1(marked, enabled, hidden, stability, threshold)
      IS DISTINCT FROM expected
  ) THEN RAISE EXCEPTION 'Unexpected directional knowledge'; END IF;
END
$test$;

SET LOCAL request.jwt.claim.sub = :'learner_id';
SET LOCAL test.progress_language = :'language';
DO $test$
DECLARE
  v_language text := current_setting('test.progress_language');
  learner uuid := auth.uid();
  topic uuid;
  requested uuid[];
  expected_catalog uuid[];
  actual_catalog uuid[];
  disabled jsonb;
  starters uuid[];
  snapshot jsonb;
  details jsonb;
  personal jsonb;
  another uuid := gen_random_uuid();
  sample uuid;
BEGIN
  PERFORM set_config('request.jwt.claim.session_id', '', true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM public.get_word_progress_v1(v_language, '{}');
    RAISE EXCEPTION 'Missing first-party session accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.session_id', (
    SELECT s.id::text FROM auth.sessions s
    CROSS JOIN private.api_session_boundary b
    WHERE s.user_id = learner AND s.created_at >= b.sessions_not_before
      AND (s.not_after IS NULL OR s.not_after > now())
      AND NOT EXISTS (SELECT 1 FROM public.connected_client_sessions c WHERE c.auth_session_id = s.id)
    ORDER BY s.created_at DESC LIMIT 1
  ), true);
  IF NOT private.api_session_allowed_v1(true) THEN
    RAISE EXCEPTION 'Use an existing local learner with a first-party auth session';
  END IF;
  SELECT COALESCE(array_agg(l.id), '{}') INTO requested FROM public.word_lists l WHERE l.language_code = v_language;

  -- Keep the per-entry predicate as an independent reference for the batched reader.
  starters := private.free_training_collections_v2(learner);
  SELECT material_preferences->'disabledDictionaryIds' INTO disabled
    FROM public.user_settings WHERE user_id = learner;
  SELECT array_agg(l.id ORDER BY l.id) INTO expected_catalog
    FROM public.word_lists l
    WHERE l.language_code = v_language AND COALESCE(l.id = ANY(starters), true)
      AND private.curated_collection_in_catalog_v1(learner, l.id)
      AND EXISTS (
        SELECT 1 FROM public.word_list_items i JOIN private.active_word_entries e ON e.id=i.word_id
        WHERE i.list_id=l.id AND (e.dictionary_id IS NULL OR (
          NOT (COALESCE(disabled, '[]'::jsonb) ? e.dictionary_id::text)
          AND public.can_browse_dictionary(learner, e.dictionary_id)))
      );

  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM public.get_word_progress_v1('invalid language', '{}');
    RAISE EXCEPTION 'Invalid language accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  SELECT array_agg(id ORDER BY id) INTO actual_catalog
    FROM public.get_enabled_curated_training_list_ids_v1(v_language);
  IF actual_catalog IS DISTINCT FROM expected_catalog THEN
    RAISE EXCEPTION 'Catalog does not match individual entry permissions';
  END IF;
  IF actual_catalog IS NOT NULL AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(public.get_word_progress_v1(v_language, actual_catalog[1:1])) item,
      LATERAL jsonb_array_elements_text(item->'lists') member
    WHERE member::uuid = ANY(requested) AND member::uuid <> actual_catalog[1]
  ) THEN RAISE EXCEPTION 'Requested subset expanded to another editorial list'; END IF;

  snapshot := public.get_word_progress_v1(v_language, requested);
  IF jsonb_array_length(snapshot) = 0 THEN RAISE EXCEPTION 'No accessible test material'; END IF;
  IF snapshot IS DISTINCT FROM public.get_word_progress_v1(v_language, requested || requested || another)
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(snapshot) v
      WHERE v ?| ARRAY['word', 'definition'] OR (v->'lists') ? another::text)
    OR jsonb_array_length(snapshot) <> (SELECT count(DISTINCT v->>'id') FROM jsonb_array_elements(snapshot) v)
    THEN RAISE EXCEPTION 'Duplicate, out of scope or detailed data in compact result'; END IF;

  personal := public.get_word_progress_v1(v_language, '{}');
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(personal) v
    WHERE jsonb_array_length(v->'lists') <> jsonb_array_length(v->'personalLists')
      OR jsonb_array_length(v->'lists') = 0) THEN
    RAISE EXCEPTION 'Empty editorial request expanded selection';
  END IF;

  SELECT (v->>'id')::uuid INTO STRICT sample FROM jsonb_array_elements(snapshot) v LIMIT 1;
  details := public.get_word_progress_v1(v_language, requested, sample);
  IF jsonb_array_length(details) <> 1 OR (details->0->>'id')::uuid <> sample
    OR NOT ((details->0) ?& ARRAY['word','definition'])
    OR public.get_word_progress_v1(v_language, requested, another) <> '[]'::jsonb
    OR public.get_word_progress_v1('zz', requested, sample) <> '[]'::jsonb THEN
    RAISE EXCEPTION 'Entry lookup crossed language or membership boundary';
  END IF;
  FOR topic IN SELECT DISTINCT item::uuid FROM jsonb_array_elements(snapshot) v,
      LATERAL jsonb_array_elements_text(v->'lists') item
  LOOP
    details := public.get_word_progress_v1(v_language, requested, NULL, topic);
    IF jsonb_array_length(details) <> jsonb_array_length(snapshot)
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(details) v
        WHERE ((v->'lists') ? topic::text) IS DISTINCT FROM (v ? 'word')
          OR (v ? 'word') IS DISTINCT FROM (v ? 'definition'))
      THEN RAISE EXCEPTION 'Topic projection leaked or dropped definitions'; END IF;
  END LOOP;
  EXECUTE 'RESET ROLE';

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(snapshot) v
    WHERE NOT private.entry_access_v1(learner, (v->>'id')::uuid, 'train')
       OR NOT private.entry_access_v1(learner, (v->>'id')::uuid, 'browse')
       OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(v->'personalLists') item
         WHERE NOT EXISTS (SELECT 1 FROM public.user_word_lists l
           JOIN public.user_word_list_items i ON i.list_id = l.id
           WHERE l.id = (item->>'id')::uuid AND l.name = item->>'name'
             AND l.user_id = learner AND i.word_id = (v->>'id')::uuid)
       )
  ) THEN RAISE EXCEPTION 'Entry or personal list access violation'; END IF;
END
$test$;
ROLLBACK;
