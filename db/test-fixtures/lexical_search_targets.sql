-- Synthetic regression for concurrent lemma/form hits and exact link targets.
BEGIN;
DO $test$
DECLARE
  learner uuid := gen_random_uuid();
  visible_dictionary uuid := gen_random_uuid();
  hidden_dictionary uuid := gen_random_uuid();
  visible_run uuid := gen_random_uuid();
  hidden_run uuid := gen_random_uuid();
  lemma uuid := gen_random_uuid();
  upper_lemma uuid := gen_random_uuid();
  matched_sense uuid := gen_random_uuid();
  sibling_sense uuid := gen_random_uuid();
  hidden_sense uuid := gen_random_uuid();
  hidden_only_sense uuid := gen_random_uuid();
  collection_id uuid := gen_random_uuid();
  scheme constant text := 'test-lexical-search';
  hit_text constant text := 'daxle';
  item record;
  page jsonb;
  token text;
  targets jsonb;
  expected_ids jsonb := jsonb_build_array(lemma, upper_lemma, matched_sense);
  scope jsonb := jsonb_build_object('kind', 'collection', 'id', collection_id, 'collectionType', 'curated');
BEGIN
  INSERT INTO public.languages(code, name) VALUES ('nl', 'Nederlands') ON CONFLICT DO NOTHING;
  INSERT INTO auth.users(id, email) VALUES (learner, learner::text || '@lexical-search.invalid');
  PERFORM set_config('request.jwt.claim.sub', learner::text, true);

  INSERT INTO public.dictionaries(id, language_code, slug, name, publication_state)
  VALUES (visible_dictionary, 'nl', visible_dictionary::text, 'Lexical search fixture', 'general'),
         (hidden_dictionary, 'nl', hidden_dictionary::text, 'Unpublished lexical search fixture', 'unpublished');
  INSERT INTO private.dictionary_import_runs(
    id, dictionary_id, identity_scheme_version, artifact_format_version,
    manifest_checksum, input_checksum, source_record_count, artifact_count, status
  ) VALUES (visible_run, visible_dictionary, scheme, 'fixture', 'fixture', 'fixture', 4, 4, 'completed'),
           (hidden_run, hidden_dictionary, scheme, 'fixture', 'fixture', 'fixture', 2, 2, 'completed');

  FOR item IN SELECT * FROM (VALUES
    (lemma, visible_dictionary, visible_run, hit_text, 'lemma:1', 'lemma', 1, 'noun'),
    (upper_lemma, visible_dictionary, visible_run, initcap(hit_text), 'proper:1', 'proper', 1, 'noun'),
    (matched_sense, visible_dictionary, visible_run, 'fixtureverb', 'verb:1', 'verb', 1, 'verb'),
    (sibling_sense, visible_dictionary, visible_run, 'fixtureverb', 'verb:2', 'verb', 2, 'verb'),
    (hidden_sense, hidden_dictionary, hidden_run, hit_text, 'verb:1', 'hidden', 1, 'noun'),
    (hidden_only_sense, hidden_dictionary, hidden_run, 'hiddenlexeme', 'hidden:2', 'hidden-only', 1, 'noun')
  ) AS entry(id, dictionary_id, run_id, headword, sense_key, article_key, ordinal, part)
  LOOP
    INSERT INTO public.word_entries(
      id, dictionary_id, language_code, headword, meaning_id, part_of_speech,
      raw, management_kind, source_lifecycle
    ) VALUES (
      item.id, item.dictionary_id, 'nl', item.headword, item.ordinal, item.part,
      '{"meanings":[{"definition":"Lexical search fixture."}]}', 'source', 'active'
    );
    INSERT INTO private.source_entry_bindings(
      dictionary_id, identity_scheme_version, source_entry_key, source_group_key, sense_ordinal,
      word_entry_id, binding_state, first_seen_run_id, last_seen_run_id, manifest_checksum,
      content_fingerprint_version, content_fingerprint, identity_evidence, reconciliation_decision
    ) VALUES (
      item.dictionary_id, scheme, item.sense_key, item.article_key, item.ordinal, item.id,
      'active', item.run_id, item.run_id, 'fixture', 'fixture', item.id::text, '{}', '{}'
    );
    IF item.id IN (lemma, matched_sense) THEN
      INSERT INTO public.word_forms(language_code, dictionary_id, form, word_id, headword)
      VALUES ('nl', item.dictionary_id, hit_text, item.id, item.headword);
    END IF;
    PERFORM public.refresh_dictionary_search_document(item.id, 2);
  END LOOP;

  INSERT INTO public.word_lists(id, language_code, slug, name)
  VALUES (collection_id, 'nl', collection_id::text, 'Lexical search material');
  INSERT INTO public.word_list_items(list_id, word_id)
  SELECT collection_id, unnest(ARRAY[lemma, upper_lemma, matched_sense, sibling_sense]);

  FOR item IN SELECT * FROM (VALUES
    ('Platform V2 catalog', public.lookup_platform_v2_entries(NULL, true, hit_text, 'nl')),
    ('Platform V2 signed in', public.lookup_platform_v2_entries(learner, false, hit_text, 'nl')),
    ('Library', public.lookup_platform_v2_library_entries(learner, hit_text, 'nl', ARRAY[visible_dictionary])),
    ('Library filters', public.lookup_platform_v2_library_filtered_entries(learner, hit_text, 'nl', ARRAY[visible_dictionary])),
    ('Library material', public.lookup_platform_v2_library_material_entries(learner, hit_text, 'nl', p_material => scope))
  ) AS reader(name, result)
  LOOP
    IF item.result ? 'error' OR jsonb_array_length(item.result->'items') IS DISTINCT FROM 4
       OR item.result#>'{items,0}' @> jsonb_build_object('id', lemma, 'search_match_group', 'exact-headword') IS NOT TRUE
       OR item.result#>'{items,1}' @> jsonb_build_object('id', upper_lemma, 'search_match_group', 'exact-headword') IS NOT TRUE
       OR item.result#>'{items,2}' @> jsonb_build_object('id', matched_sense, 'search_match_group', 'lemma-or-inflection', 'search_matched_text', hit_text) IS NOT TRUE
       OR (item.result#>>'{items,3,id}')::uuid IS DISTINCT FROM sibling_sense
       OR item.result#>'{items,3}' ? 'search_match_group' OR item.result#>'{items,3}' ? 'search_matched_text' THEN
      RAISE EXCEPTION '% returned wrong order or sense evidence: %', item.name, item.result;
    END IF;
    IF item.name IN ('Library filters', 'Library material') AND (
      (item.result#>>'{page,totalMeanings}')::integer IS DISTINCT FROM 3
      OR item.result#>'{page,matchingEntryIds}' @> expected_ids IS NOT TRUE
      OR jsonb_array_length(item.result#>'{page,matchingEntryIds}') IS DISTINCT FROM 3
    ) THEN
      RAISE EXCEPTION '% counted unmatched sibling as a hit: %', item.name, item.result;
    END IF;
  END LOOP;

  page := public.lookup_platform_v2_library_filtered_entries(learner, hit_text, 'nl', ARRAY[visible_dictionary],
    p_filters => '{"parts":["verb"]}');
  IF page#>'{page,matchingEntryIds}' IS DISTINCT FROM jsonb_build_array(matched_sense)
     OR (page#>>'{page,totalMeanings}')::integer IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'filtered search did not retain only the matching verb sense: %', page;
  END IF;

  token := public.lookup_platform_v2_entries(NULL, true, hit_text, 'nl', p_group_limit => 2)#>>'{page,nextGroupCursor}';
  page := public.lookup_platform_v2_entries(NULL, true, hit_text, 'nl', token, 2);
  IF token IS NULL OR jsonb_array_length(page->'items') IS DISTINCT FROM 2
     OR (page#>>'{items,0,id}')::uuid IS DISTINCT FROM matched_sense
     OR (page#>>'{items,1,id}')::uuid IS DISTINCT FROM sibling_sense
     OR page#>>'{page,nextGroupCursor}' IS NOT NULL THEN
    RAISE EXCEPTION 'lookup cursor skipped or duplicated an article: %', page;
  END IF;

  token := public.lookup_platform_v2_library_filtered_entries(learner, hit_text, 'nl', ARRAY[visible_dictionary],
    p_group_limit => 2)#>>'{page,nextGroupCursor}';
  page := public.lookup_platform_v2_library_filtered_entries(learner, hit_text, 'nl', ARRAY[visible_dictionary], token, 2);
  IF token IS NULL OR page#>'{page,matchingEntryIds}' IS DISTINCT FROM jsonb_build_array(matched_sense)
     OR (page#>>'{page,totalMeanings}')::integer IS DISTINCT FROM 3
     OR page#>>'{page,nextGroupCursor}' IS NOT NULL THEN
    RAISE EXCEPTION 'filtered lookup cursor lost matching IDs or overall counts: %', page;
  END IF;

  FOR item IN SELECT * FROM (VALUES
    ('grouped catalog', public.search_public_dictionary_groups_v1(hit_text, 'nl', 'headwords')#>'{groups,0,items}'),
    ('grouped signed in', public.search_dictionary_groups_v1(hit_text, 'nl', ARRAY[visible_dictionary], 'headwords')#>'{groups,0,items}'),
    ('Library category', public.search_library_category_v1(learner, hit_text, 'nl', ARRAY[visible_dictionary], p_group => 'headwords')#>'{groups,0,items}')
  ) AS reader(name, hits)
  LOOP
    IF jsonb_array_length(item.hits) IS DISTINCT FROM 3
       OR (item.hits#>>'{0,entry,id}')::uuid IS DISTINCT FROM lemma
       OR (item.hits#>>'{1,entry,id}')::uuid IS DISTINCT FROM upper_lemma
       OR (item.hits#>>'{2,entry,id}')::uuid IS DISTINCT FROM matched_sense
       OR item.hits#>>'{2,match,relation}' IS DISTINCT FROM 'inflection'
       OR item.hits#>>'{2,match,matchedText}' IS DISTINCT FROM hit_text THEN
      RAISE EXCEPTION '% lost direct ranked hits: %', item.name, item.hits;
    END IF;
  END LOOP;

  -- The same key exists in both dictionaries. The target key and active source
  -- binding must select the visible dictionary's exact sense.
  targets := jsonb_build_array(
    jsonb_build_object('sourceEntryId', lemma, 'targetSourceEntryKey', 'verb:1'),
    jsonb_build_object('sourceEntryId', lemma, 'targetSourceEntryKey', 'verb:1'),
    jsonb_build_object('sourceEntryId', lemma, 'targetSourceEntryKey', 'proper:1'),
    jsonb_build_object('sourceEntryId', lemma, 'targetSourceEntryKey', 'hidden:2'),
    jsonb_build_object('sourceEntryId', hidden_sense, 'targetSourceEntryKey', 'hidden:2')
  );
  FOR item IN SELECT * FROM (VALUES
    (public.resolve_platform_v2_lexical_targets(NULL, true, targets)),
    (public.resolve_platform_v2_lexical_targets(learner, false, targets))
  ) AS reader(result)
  LOOP
    IF jsonb_array_length(item.result->'targets') IS DISTINCT FROM 2
       OR item.result->'targets' @> jsonb_build_array(
         jsonb_build_object('sourceEntryId', lemma, 'targetSourceEntryKey', 'verb:1', 'entryId', matched_sense),
         jsonb_build_object('sourceEntryId', lemma, 'targetSourceEntryKey', 'proper:1', 'entryId', upper_lemma)
       ) IS NOT TRUE
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(item.result->'targets') AS target
         WHERE (target->>'headwordGroupId')::uuid IS NULL
         OR (target->>'headwordGroupId')::uuid IS DISTINCT FROM private.library_entry_group_id_v1((target->>'entryId')::uuid)) THEN
      RAISE EXCEPTION 'source key resolved outside the exact visible sense/group: %', item.result;
    END IF;
  END LOOP;

  UPDATE private.source_entry_bindings SET binding_state = 'retired' WHERE word_entry_id = matched_sense;
  IF jsonb_array_length(public.resolve_platform_v2_lexical_targets(NULL, true, targets)->'targets') IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'retired target binding remained resolvable';
  END IF;
END;
$test$;
ROLLBACK;
