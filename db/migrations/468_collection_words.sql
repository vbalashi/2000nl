BEGIN;

-- Resolve the same ordinary-card evidence as Progress. A displayed article is
-- authorized before following an approved link to its shared learning record.
-- An absent language is used only by internal multi-language membership reads.
CREATE FUNCTION private.accessible_learning_entries_v1(p_user uuid,p_ids uuid[],p_language text)
RETURNS TABLE(entry_id uuid,learning_id uuid)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  prefs jsonb;
  starters uuid[] := private.free_training_collections_v2(p_user);
BEGIN
  SELECT material_preferences INTO prefs FROM public.user_settings WHERE user_id=p_user;
  RETURN QUERY
  WITH candidates AS MATERIALIZED (
    SELECT e.id,e.dictionary_id,e.language_code
    FROM (SELECT DISTINCT unnest(p_ids) id) requested
    JOIN private.active_word_entries e ON e.id=requested.id
    WHERE (p_language IS NULL OR e.language_code=p_language)
      AND (coalesce(prefs->'learningLanguages','[]'::jsonb)='[]'::jsonb
        OR prefs->'learningLanguages' @> jsonb_build_array(jsonb_build_object('code',e.language_code,'paused',false)))
      AND NOT private.is_pointer_only_dictionary_entry_v1(e.raw)
      AND NOT private.dictionary_entry_reference_only_v1(e.management_kind,e.raw)
      AND (starters IS NULL OR e.id IN (
        SELECT f.entry_id FROM private.free_training_entries_v2(p_user,starters) f))
  ), sources AS MATERIALIZED (
    SELECT d.id,d.kind,d.owner_user_id,d.language_code FROM public.dictionaries d
    WHERE d.id IN (SELECT dictionary_id FROM candidates)
      AND NOT (coalesce(prefs->'disabledDictionaryIds','[]'::jsonb) ? d.id::text)
      AND (d.kind='user' OR (public.can_browse_dictionary(p_user,d.id)
        AND public.can_access_dictionary(p_user,d.id,'read')))
  ), borrowed AS MATERIALIZED (
    SELECT c.id FROM candidates c JOIN sources d ON d.id=c.dictionary_id
    WHERE d.kind='user' AND d.owner_user_id<>p_user
  ), shared AS MATERIALIZED (
    SELECT g.entry_id FROM private.shared_author_entry_ids_v1(p_user,ARRAY(SELECT id FROM borrowed)) g
    WHERE EXISTS (SELECT FROM borrowed)
  ), visible AS MATERIALIZED (
    SELECT c.id,c.language_code FROM candidates c
    LEFT JOIN sources d ON d.id=c.dictionary_id AND d.language_code=c.language_code
    WHERE c.dictionary_id IS NULL OR d.kind<>'user' OR d.owner_user_id=p_user
      OR (d.kind='user' AND c.id IN (SELECT g.entry_id FROM shared g))
  ), links AS MATERIALIZED (
    SELECT link.src,link.dst FROM (
      SELECT DISTINCT v.language_code FROM visible v JOIN private.training_links l
        ON l.user_id=p_user AND l.source_entry_id=v.id AND l.use_in_collections
    ) languages CROSS JOIN LATERAL
      private.progress_links_v1(p_user,languages.language_code,prefs->'disabledDictionaryIds') link
  ), authorized AS MATERIALIZED (
    SELECT v.id,coalesce(l.dst,v.id) schedule FROM visible v LEFT JOIN links l ON l.src=v.id
    WHERE l.dst IS NOT NULL OR v.id NOT IN (
      SELECT source_entry_id FROM private.training_links WHERE user_id=p_user)
  )
  SELECT a.id,a.schedule FROM authorized a;
END;
$$;

CREATE FUNCTION private.meaning_knowledge_v1(p_user uuid,p_ids uuid[],p_language text)
RETURNS TABLE(entry_id uuid,learning_id uuid,known boolean,started boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE threshold numeric;
BEGIN
  SELECT graduation_threshold INTO STRICT threshold FROM public.training_scenarios WHERE id='understanding';
  IF threshold IS NULL THEN RAISE EXCEPTION 'word_progress_threshold_unavailable'; END IF;
  RETURN QUERY
  WITH authorized AS MATERIALIZED (
    SELECT m.entry_id AS id,m.learning_id AS schedule
    FROM private.accessible_learning_entries_v1(p_user,p_ids,p_language) m
  ), directions AS (
    SELECT a.id,a.schedule,private.word_progress_direction_v1(k.id IS NOT NULL,
      s.fsrs_enabled,s.hidden,s.fsrs_stability,threshold) state
    FROM authorized a CROSS JOIN (VALUES ('word-to-definition'),('definition-to-word')) mode(card_type_id)
    LEFT JOIN public.user_card_status s ON s.user_id=p_user AND s.entry_id=a.schedule
      AND s.card_type_id=mode.card_type_id
    LEFT JOIN public.user_card_known_marks k ON k.user_id=p_user AND k.entry_id=a.schedule
      AND k.card_type_id=mode.card_type_id AND k.cleared_at IS NULL
  )
  SELECT d.id,d.schedule,bool_and(d.state>=2),bool_or(d.state>0)
  FROM directions d GROUP BY d.id,d.schedule;
END;
$$;

CREATE FUNCTION public.read_meaning_knowledge_v1(p_entry_ids uuid[],p_language_code text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE principal uuid := auth.uid();
BEGIN
  IF principal IS NULL OR NOT coalesce(private.api_session_allowed_v1(true),false)
    OR NOT coalesce(private.admission_allowed(principal),false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;
  IF p_entry_ids IS NULL OR cardinality(p_entry_ids)>500 OR array_position(p_entry_ids,NULL) IS NOT NULL
    OR p_language_code IS NULL OR p_language_code !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' THEN
    RAISE EXCEPTION 'invalid_knowledge_scope' USING ERRCODE='22023';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.entry_id,'learningId',m.learning_id,
    'known',m.known) ORDER BY m.entry_id),'[]'::jsonb)
    FROM private.meaning_knowledge_v1(principal,p_entry_ids,p_language_code) m);
END;
$$;

-- Retain the existing label, group and collection access paths. Unfiltered
-- Library requests continue to use exactly that projection.
CREATE FUNCTION private.collection_meanings_v1(p_user uuid,p_material jsonb,p_language text)
RETURNS TABLE(entry_id uuid,known boolean,started boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH members AS MATERIALIZED (
    SELECT m.entry_id FROM private.library_material_entry_ids_v1(p_user,p_material) m
    WHERE p_material->>'kind'='collection' AND (p_material->>'collectionType'='user'
      OR private.curated_collection_in_catalog_v1(p_user,(p_material->>'id')::uuid))
  )
  SELECT DISTINCT ON (k.learning_id) k.entry_id,k.known,k.started
  FROM private.meaning_knowledge_v1(p_user,ARRAY(SELECT entry_id FROM members),p_language) k
  ORDER BY k.learning_id,(k.entry_id=k.learning_id) DESC,k.entry_id
$$;

CREATE FUNCTION private.collection_word_definition_v1(p_raw jsonb)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT coalesce(nullif(btrim(p_raw#>>'{meanings,0,definition}'),''),p_raw->>'definition','')
$$;

-- Prefer Unicode lowercasing even on a C-locale development cluster.
DO $fold$
BEGIN
  EXECUTE format($fn$
    CREATE FUNCTION private.collection_lower_v1(value text)
    RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS
    'SELECT lower(value COLLATE %s)'
  $fn$,coalesce(to_regcollation('pg_catalog."und-x-icu"')::text,'"default"'));
END;
$fold$;

CREATE FUNCTION public.read_collection_words_v1(p_list_id uuid,p_kind text,p_language_code text,p_summary boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  principal uuid := auth.uid();
  material jsonb;
  result jsonb;
BEGIN
  IF principal IS NULL OR NOT coalesce(private.api_session_allowed_v1(true),false)
    OR NOT coalesce(private.admission_allowed(principal),false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;
  IF p_list_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('user','received','editorial')
    OR p_summary IS NULL OR p_language_code IS NULL OR p_language_code !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' THEN
    RAISE EXCEPTION 'invalid_collection_scope' USING ERRCODE='22023';
  END IF;
  IF NOT (
    (p_kind='user' AND EXISTS (SELECT FROM public.user_word_lists WHERE id=p_list_id AND user_id=principal))
    OR (p_kind='received' AND EXISTS (
      SELECT FROM private.live_collection_access_paths_v1 a JOIN public.user_word_lists l
        ON l.id=a.collection_id AND l.user_id=a.owner_user_id
      WHERE a.user_id=principal AND a.owner_user_id<>principal AND a.collection_id=p_list_id))
    OR (p_kind='editorial' AND EXISTS (SELECT FROM public.word_lists
      WHERE id=p_list_id AND language_code=p_language_code
        AND private.curated_collection_in_catalog_v1(principal,p_list_id)
        -- An empty editorial list is different from one whose sources have
        -- all been withdrawn. A disabled preference alone is not revocation.
        AND (NOT EXISTS (SELECT FROM public.word_list_items WHERE list_id=p_list_id)
          OR EXISTS (SELECT FROM public.word_list_items i
            JOIN private.active_word_entries e ON e.id=i.word_id
            WHERE i.list_id=p_list_id AND (e.dictionary_id IS NULL
              OR public.can_browse_dictionary(principal,e.dictionary_id))))))
  ) THEN RETURN NULL; END IF;
  material:=jsonb_build_object('kind','collection','id',p_list_id,
    'collectionType',CASE WHEN p_kind='editorial' THEN 'curated' ELSE 'user' END);

  WITH meanings AS MATERIALIZED (
    SELECT * FROM private.collection_meanings_v1(principal,material,p_language_code)
  )
  SELECT jsonb_build_object('id',p_list_id,'kind',p_kind,'language',p_language_code,
    'total',count(*),'known',count(*) FILTER (WHERE m.known),'started',count(*) FILTER (WHERE m.started))
    || CASE WHEN p_summary THEN '{}'::jsonb ELSE jsonb_build_object('words',(
      SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'dictionaryId',e.dictionary_id,
          'groupId',coalesce(src.id,own.id),'word',e.headword,'part',coalesce(e.part_of_speech,''),
          'definition',private.collection_word_definition_v1(e.raw),'known',w.known)
        ORDER BY lower(e.headword),e.id),'[]'::jsonb)
      FROM meanings w JOIN private.active_word_entries e ON e.id=w.entry_id
      LEFT JOIN private.source_entry_bindings b ON b.word_entry_id=e.id AND b.binding_state='active'
      LEFT JOIN private.article_members_v1 src ON src.management_kind='source' AND src.dictionary_id=b.dictionary_id
        AND src.identity_scheme_version=b.identity_scheme_version AND src.source_group_key=b.source_group_key
      LEFT JOIN private.article_members_v1 own ON own.management_kind='user' AND own.singleton_entry_id=e.id
    )) END INTO result FROM meanings m;
  RETURN result;
END;
$$;

-- A narrowed projection is server-owned. The client can never supply an entry
-- list as proof of membership. Apply it before grouping, paging and cursor hashing.
CREATE FUNCTION private.valid_collection_projection_v1(scope jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT NOT (scope ?| ARRAY['progress','contains']) OR (
    coalesce(scope->>'progress','') IN ('all','known','remaining')
    AND (NOT (scope ? 'contains') OR (jsonb_typeof(scope->'contains')='string'
      AND length(btrim(scope->>'contains'))>0 AND length(scope->>'contains')<=200)))
$$;

CREATE FUNCTION private.projected_material_entry_ids_v1(p_user_id uuid,p_material jsonb)
RETURNS TABLE(entry_id uuid) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE term text;
BEGIN
  IF NOT coalesce(p_material ?| ARRAY['progress','contains'],false) THEN
    RETURN QUERY SELECT m.entry_id FROM private.library_material_entry_ids_v1(p_user_id,p_material) m;
    RETURN;
  END IF;
  IF p_material->>'kind' IS DISTINCT FROM 'collection' OR NOT private.valid_collection_projection_v1(p_material) THEN
    RAISE EXCEPTION 'invalid_collection_projection' USING ERRCODE='22023';
  END IF;
  term:=private.collection_lower_v1(btrim(p_material->>'contains'));
  RETURN QUERY
    SELECT m.entry_id FROM private.collection_meanings_v1(p_user_id,p_material,NULL) m
    JOIN private.active_word_entries e ON e.id=m.entry_id
    WHERE (p_material->>'progress'='all' OR m.known=(p_material->>'progress'='known'))
      AND (term IS NULL OR strpos(private.collection_lower_v1(e.headword),term)>0
        OR strpos(private.collection_lower_v1(private.collection_word_definition_v1(e.raw)),term)>0);
END;
$$;

-- Extend the current validation points without replacing the search engines,
-- their scope revisions or their existing permission checks.
DO $projection$
DECLARE sig regprocedure; body text; anchor text;
BEGIN
  FOREACH sig IN ARRAY ARRAY[
    'public.lookup_platform_v2_library_material_entries(uuid,text,text,uuid[],text,integer,integer,jsonb,jsonb)'::regprocedure,
    'private.search_library_category_pre375(uuid,text,text,uuid[],jsonb,jsonb,text,integer,text)'::regprocedure
  ] LOOP
    body:=pg_get_functiondef(sig);
    IF cardinality(string_to_array(body,'private.library_material_entry_ids_v1('))<>3 THEN
      RAISE EXCEPTION 'Unexpected Library revision checks %',sig;
    END IF;
    body:=replace(body,'private.library_material_entry_ids_v1(','private.projected_material_entry_ids_v1(');
    anchor:=$old$key NOT IN ('kind','id','collectionType'))$old$;
    IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'Unexpected Library material validator %',sig; END IF;
    EXECUTE replace(body,anchor,$new$key NOT IN ('kind','id','collectionType','progress','contains'))
      OR (p_material ?| ARRAY['progress','contains'] AND p_material->>'kind'<>'collection')
      OR NOT private.valid_collection_projection_v1(p_material)$new$);
  END LOOP;
  body:=pg_get_functiondef('private.readable_material_entry_ids_v1(uuid,jsonb)'::regprocedure);
  IF cardinality(string_to_array(body,'private.library_material_entry_ids_v1('))<>2 THEN
    RAISE EXCEPTION 'Unexpected readable material scope';
  END IF;
  EXECUTE replace(body,'private.library_material_entry_ids_v1(','private.projected_material_entry_ids_v1(');

  body:=pg_get_functiondef('private.valid_training_library_selection_v1(jsonb)'::regprocedure);
  anchor:=$old$'languageCode','articles'))$old$;
  IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'Unexpected training selection validator'; END IF;
  EXECUTE replace(body,anchor,$new$'languageCode','articles','progress','contains'))
    OR NOT private.valid_collection_projection_v1(p_value)
    OR (p_value?'progress' AND (p_value?'labelId' OR NOT (p_value?'languageCode')))$new$);

  body:=pg_get_functiondef('private.training_library_selection_entry_ids_v1(uuid,uuid,text,jsonb)'::regprocedure);
  -- Personal articles may span several singleton rows or acquire a new
  -- presentation ID after a split. Include/exclude by the same ID as Words.
  anchor:='SELECT g.* FROM private.platform_v2_headword_groups g';
  IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'Unexpected selected article identity'; END IF;
  body:=replace(body,anchor,'SELECT g.* FROM private.article_members_v1 g');
  anchor:=$old$IF NULLIF(btrim(choice->>'query'),'') IS NULL THEN$old$;
  IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'Unexpected training material scope'; END IF;
  EXECUTE replace(body,anchor,$new$IF choice?'progress' THEN
    IF material->>'kind' IS DISTINCT FROM 'collection' THEN RAISE EXCEPTION 'invalid_training_filter'; END IF;
    material:=material||jsonb_build_object('progress',choice->>'progress')
      ||CASE WHEN choice?'contains' THEN jsonb_build_object('contains',choice->>'contains') ELSE '{}'::jsonb END;
  END IF;
  $new$||anchor);
END;
$projection$;

-- Resolve the entire count cohort in one batch, before count sorting and
-- paging. Each list counts a shared schedule once, without fetching FSRS.
DO $catalog$
DECLARE
  body text:=pg_get_functiondef('public.read_personal_collection_catalog_v2(text,text,text,uuid,text,jsonb,integer,text)'::regprocedure);
  first_marker constant text:='), members AS MATERIALIZED (';
  last_marker constant text:='), ordered AS MATERIALIZED (';
BEGIN
  IF cardinality(string_to_array(body,first_marker))<>2 OR cardinality(string_to_array(body,last_marker))<>2
    OR position('SELECT member.collection_id,count(*) AS item_count FROM members member' IN body)=0 THEN
    RAISE EXCEPTION 'Unexpected personal catalog count scope';
  END IF;
  EXECUTE split_part(body,first_marker,1)||$new$), members AS MATERIALIZED (
    SELECT scope.id AS collection_id,item.word_id FROM count_scope scope
    JOIN public.user_word_list_items item ON item.list_id=scope.id
  ), accessible AS MATERIALIZED (
    SELECT * FROM private.accessible_learning_entries_v1(principal,ARRAY(SELECT DISTINCT word_id FROM members),language)
  ), counts AS MATERIALIZED (
    SELECT m.collection_id,count(DISTINCT a.learning_id) AS item_count
    FROM members m JOIN accessible a ON a.entry_id=m.word_id GROUP BY m.collection_id
  ), ordered AS MATERIALIZED ($new$||split_part(body,last_marker,2);
END;
$catalog$;

REVOKE ALL ON FUNCTION private.accessible_learning_entries_v1(uuid,uuid[],text),
  private.meaning_knowledge_v1(uuid,uuid[],text),
  private.collection_meanings_v1(uuid,jsonb,text),
  private.collection_word_definition_v1(jsonb),private.collection_lower_v1(text),
  private.valid_collection_projection_v1(jsonb),private.projected_material_entry_ids_v1(uuid,jsonb),
  public.read_collection_words_v1(uuid,text,text,boolean),public.read_meaning_knowledge_v1(uuid[],text)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.read_collection_words_v1(uuid,text,text,boolean),
  public.read_meaning_knowledge_v1(uuid[],text) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
