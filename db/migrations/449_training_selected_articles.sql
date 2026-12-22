BEGIN;

-- Keep manual Library selections bounded, alongside the full filter.
CREATE OR REPLACE FUNCTION private.valid_training_library_selection_v1(p_value jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF p_value IS NULL THEN RETURN true; END IF;
 IF jsonb_typeof(p_value)<>'object' OR NOT(p_value ?& ARRAY['query','category'])
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_value) key WHERE key NOT IN ('query','category','labelId','labelName','languageCode','articles'))
 OR jsonb_typeof(p_value->'query')<>'string' OR length(p_value->>'query')>200
 OR jsonb_typeof(p_value->'category')<>'string' OR p_value->>'category' NOT IN ('headwords','examples','definitions','alphabetical')
 OR (p_value?'languageCode' AND (jsonb_typeof(p_value->'languageCode')<>'string' OR length(p_value->>'languageCode')>35 OR p_value->>'languageCode'!~'^[a-z]{2,3}(-[a-z0-9]{2,8})*$'))
 OR (p_value?'labelId' AND (jsonb_typeof(p_value->'labelId')<>'string' OR p_value->>'labelId'!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'))
 OR (p_value?'labelName' AND (jsonb_typeof(p_value->'labelName')<>'string' OR length(p_value->>'labelName')>200)) THEN RETURN false; END IF;
 IF p_value?'articles' THEN
  IF p_value->>'category'<>'headwords' OR NOT (p_value?'languageCode')
    OR jsonb_typeof(p_value->'articles')<>'object'
    OR NOT ((p_value->'articles') ?& ARRAY['all','groups'])
    OR (p_value->'articles') - 'all' - 'groups' <> '{}'::jsonb
    OR jsonb_typeof(p_value#>'{articles,all}')<>'boolean'
    OR jsonb_typeof(p_value#>'{articles,groups}')<>'array'
    OR jsonb_array_length(p_value#>'{articles,groups}') NOT BETWEEN 1 AND 200 THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_value#>'{articles,groups}') AS ids(id)
     GROUP BY id HAVING id IS NULL OR count(*)>1 OR id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    THEN RETURN false; END IF;
 END IF;
 RETURN true;
EXCEPTION WHEN others THEN RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION private.valid_training_library_selection_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.training_library_selection_entry_ids_v1(p_user uuid,p_list_id uuid,p_list_type text,p_filter jsonb) RETURNS TABLE(entry_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
DECLARE
 choice jsonb:=p_filter->'librarySelection'; material jsonb; filters jsonb; group_page jsonb;
 language text; dictionaries uuid[]; selection jsonb;
 marked_entries uuid[]; excluding boolean;
BEGIN
 IF choice IS NULL THEN RETURN; END IF;
 p_filter:=private.resolve_training_material_selection_v1(p_user,p_list_id,p_list_type,p_filter);
 IF NOT private.valid_training_library_selection_v1(choice) THEN RAISE EXCEPTION 'invalid_training_filter'; END IF;
 -- Resolve only the bounded list of checked (or explicitly unchecked) articles.
 -- IDs never grant access. Intersect with the original Library result and
 -- the scheduler's readable material, vocabulary and part-of-speech filters.
 IF choice?'articles' THEN
  excluding := (choice#>>'{articles,all}')::boolean;
  WITH selected_groups AS MATERIALIZED (
    SELECT g.* FROM private.platform_v2_headword_groups g
    JOIN jsonb_array_elements_text(choice#>'{articles,groups}') ids(id) ON g.id=ids.id::uuid
  ), members AS (
    SELECT b.word_entry_id AS id FROM selected_groups g
    JOIN private.source_entry_bindings b ON b.dictionary_id=g.dictionary_id
      AND b.identity_scheme_version=g.identity_scheme_version AND b.source_group_key=g.source_group_key
      AND b.binding_state='active' WHERE g.management_kind='source'
    UNION ALL SELECT singleton_entry_id FROM selected_groups WHERE management_kind='user'
  )
  SELECT coalesce(array_agg(id) FILTER (WHERE id IS NOT NULL), ARRAY[]::uuid[]) INTO marked_entries FROM members;
 END IF;
 IF choice?'labelId' THEN material:=jsonb_build_object('kind','label','id',choice->>'labelId');
 ELSIF p_list_id IS NOT NULL THEN material:=jsonb_build_object('kind','collection','id',p_list_id,'collectionType',COALESCE(p_list_type,'curated')); END IF;
 IF NULLIF(btrim(choice->>'query'),'') IS NULL THEN
  IF material IS NOT NULL THEN
   RETURN QUERY SELECT selected.entry_id FROM private.readable_material_entry_ids_v1(p_user,material) selected
    JOIN private.active_word_entries e ON e.id=selected.entry_id
    WHERE (choice->>'languageCode' IS NULL OR e.language_code=choice->>'languageCode')
      AND (marked_entries IS NULL OR (e.id=ANY(marked_entries)) <> excluding);
  ELSE
   RETURN QUERY SELECT e.id FROM private.active_word_entries e
    WHERE (choice->>'languageCode' IS NULL OR e.language_code=choice->>'languageCode')
      AND (marked_entries IS NULL OR (e.id=ANY(marked_entries)) <> excluding);
  END IF;
  RETURN;
 END IF;
 IF NOT private.dictionary_search_index_ready_v1() THEN RAISE EXCEPTION 'training_library_selection_unavailable: search_index_not_ready'; END IF;
 language:=COALESCE(choice->>'languageCode',p_filter#>>'{dictionaryScope,languageCode}');
 IF language IS NULL THEN
  IF p_list_id IS NOT NULL AND p_list_type='user' THEN SELECT COALESCE(primary_language_code,language_code) INTO language FROM public.user_word_lists WHERE id=p_list_id;
  ELSIF p_list_id IS NOT NULL THEN SELECT COALESCE(primary_language_code,language_code) INTO language FROM public.word_lists WHERE id=p_list_id; END IF;
  IF language IS NULL THEN SELECT language_code INTO language FROM public.user_settings WHERE user_id=p_user; END IF;
 END IF;
 IF material IS NULL AND p_filter#>>'{dictionaryScope,mode}'='selected' THEN
  SELECT array_agg(id::uuid) INTO dictionaries FROM jsonb_array_elements_text(p_filter#>'{dictionaryScope,dictionaryIds}') id;
 END IF;
 SELECT jsonb_build_object('parts',COALESCE(jsonb_agg(CASE code
 WHEN 'zn' THEN 'noun' WHEN 'ww' THEN 'verb' WHEN 'bn' THEN 'adjective' WHEN 'bw' THEN 'adverb'
 WHEN 'vnw' THEN 'pronoun' WHEN 'vz' THEN 'preposition' WHEN 'vw' THEN 'conjunction' WHEN 'tw' THEN 'numeral'
 WHEN 'lidw' THEN 'article' WHEN 'tsw' THEN 'interjection' WHEN 'afk' THEN 'abbreviation' WHEN 'vv' THEN 'prefix' END),'[]'::jsonb)) INTO filters
 FROM jsonb_array_elements_text(COALESCE(p_filter->'partOfSpeech','[]'::jsonb)) code;
 IF jsonb_array_length(COALESCE(p_filter->'nounArticles','[]'::jsonb))=1 THEN
  filters:=filters||jsonb_build_object('article',p_filter#>>'{nounArticles,0}');
  IF NOT(filters->'parts'?'noun') THEN filters:=jsonb_set(filters,'{parts}',(filters->'parts')||'["noun"]'::jsonb); END IF;
 END IF;
 IF p_filter?'vocabulary' THEN filters:=filters||jsonb_build_object('vocabulary',p_filter->'vocabulary'); END IF;
 selection:=filters||jsonb_build_object('trainingUnpaged',true,'dictionaryIds',COALESCE(to_jsonb(dictionaries),'null'::jsonb),
  'materialSelection',p_filter->'materialSelection')||CASE WHEN material IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('material',material) END;
 IF choice->>'category'='headwords' THEN
  group_page:=private.search_library_headwords_v1(p_user,false,choice->>'query',language,dictionaries,100,NULL,selection);
 ELSIF choice->>'category'='alphabetical' THEN
  group_page:=private.search_library_alphabetical_v1(p_user,false,choice->>'query',language,dictionaries,31,NULL,selection);
 ELSE
  group_page:=private.search_library_body_v1(p_user,false,choice->>'query',language,dictionaries,choice->>'category',100,NULL,selection);
 END IF;
 IF (choice->>'category'<>'alphabetical' AND COALESCE((group_page#>>'{page,hasMore}')::boolean,false)) OR jsonb_array_length(group_page->'items')>100000 THEN RAISE EXCEPTION 'training_library_selection_too_large'; END IF;
 RETURN QUERY SELECT DISTINCT (item#>>'{entry,id}')::uuid FROM jsonb_array_elements(group_page->'items') item
  WHERE marked_entries IS NULL OR ((item#>>'{entry,id}')::uuid=ANY(marked_entries)) <> excluding;
END;
$$;
REVOKE ALL ON FUNCTION private.training_library_selection_entry_ids_v1(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
