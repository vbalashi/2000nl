BEGIN;

-- Both readers use the same catalog rules. Resolve permissions once per
-- contributing dictionary, including mixed lists and dictionary-less entries.
-- A NULL requested set means the whole catalog. An empty set means none.
CREATE FUNCTION private.enabled_training_catalog_v1(
  principal uuid, requested_language text, requested uuid[], starters uuid[], disabled jsonb
) RETURNS TABLE(id uuid) LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  WITH catalog AS MATERIALIZED (
    SELECT l.id FROM public.word_lists l
    WHERE l.language_code = requested_language
      AND (requested IS NULL OR l.id = ANY(requested))
      AND COALESCE(l.id = ANY(starters), true)
      AND private.curated_collection_in_catalog_v1(principal, l.id)
  ), sources AS MATERIALIZED (
    SELECT DISTINCT item.list_id, entry.dictionary_id
    FROM catalog c JOIN public.word_list_items item ON item.list_id = c.id
    JOIN private.active_word_entries entry ON entry.id = item.word_id
  ), dictionaries AS MATERIALIZED (
    SELECT DISTINCT dictionary_id FROM sources WHERE dictionary_id IS NOT NULL
  ), readable AS MATERIALIZED (
    SELECT d.dictionary_id FROM dictionaries d
    WHERE NOT (disabled ? d.dictionary_id::text)
      AND public.can_browse_dictionary(principal, d.dictionary_id)
  )
  SELECT c.id FROM catalog c WHERE EXISTS (
    SELECT 1 FROM sources s WHERE s.list_id = c.id AND (s.dictionary_id IS NULL
      OR s.dictionary_id IN (SELECT r.dictionary_id FROM readable r))
  )
$$;

REVOKE ALL ON FUNCTION private.enabled_training_catalog_v1(uuid,text,uuid[],uuid[],jsonb)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

CREATE OR REPLACE FUNCTION public.get_enabled_curated_training_list_ids_v1(p_language_code text)
 RETURNS TABLE(id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp'
AS $function$
DECLARE principal uuid := auth.uid(); disabled jsonb;
BEGIN
 IF principal IS NULL THEN RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501'; END IF;
 SELECT COALESCE(material_preferences->'disabledDictionaryIds','[]'::jsonb)
  INTO disabled FROM public.user_settings WHERE user_id=principal;
 disabled:=COALESCE(disabled,'[]'::jsonb);
 RETURN QUERY SELECT c.id FROM private.enabled_training_catalog_v1(
   principal, p_language_code, NULL, private.free_training_collections_v2(principal), disabled
 ) c;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_training_material_progress_v1(p_language_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp'
AS $function$
DECLARE
 principal uuid := (select auth.uid());
 v_now timestamptz := clock_timestamp();
 v_timezone text;
 v_start timestamptz;
 v_end timestamptz;
 v_disabled jsonb;
 v_materials jsonb;
BEGIN
 IF principal IS NULL THEN RETURN jsonb_build_object('error','unauthorized'); END IF;
 IF p_language_code IS NULL OR p_language_code !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' THEN
  RETURN jsonb_build_object('error','invalid_material_scope'); END IF;
 v_timezone := private.training_user_timezone_v1(principal);
 SELECT bounds.start_at,bounds.end_at INTO v_start,v_end FROM private.training_study_day_bounds_v1(v_now,v_timezone) bounds;
 SELECT settings.material_preferences->'disabledDictionaryIds' INTO v_disabled
  FROM public.user_settings settings WHERE settings.user_id=principal;
 v_disabled := COALESCE(v_disabled,'[]'::jsonb);
 WITH readable AS (
  SELECT d.id,d.name,d.kind FROM public.dictionaries d
  WHERE d.language_code=p_language_code AND public.can_access_dictionary(principal,d.id,'read')
   AND (d.kind='user' OR NOT (v_disabled ? d.id::text))
 ), entries AS (
  SELECT w.id,w.dictionary_id FROM public.word_entries w
  WHERE w.language_code=p_language_code AND (w.dictionary_id IS NULL OR w.dictionary_id IN (SELECT id FROM readable))
 ), card_state AS (
  SELECT s.entry_id,
   bool_or(s.fsrs_enabled) AS started,
   count(*) FILTER (WHERE s.fsrs_enabled AND NOT s.hidden AND s.next_review_at<v_end
    AND (s.frozen_until IS NULL OR s.frozen_until<=v_now)
    AND NOT EXISTS (SELECT 1 FROM public.user_review_log r WHERE r.user_id=principal AND r.word_id=s.entry_id
     AND r.mode=s.card_type_id AND r.review_type='new' AND r.reviewed_at>=v_start AND r.reviewed_at<v_end)) AS due
  FROM public.user_card_status s JOIN entries e ON e.id=s.entry_id
  WHERE s.user_id=principal GROUP BY s.entry_id
 ), catalog AS MATERIALIZED (
  -- Audience membership depends on the collection, never on a single word.
  SELECT l.id FROM public.word_lists l
  WHERE private.curated_collection_in_catalog_v1(principal,l.id)
 ), members AS (
  SELECT 'all'::text AS kind,NULL::uuid AS id,NULL::text AS list_type,e.id AS entry_id FROM entries e
  UNION ALL SELECT 'dictionary',e.dictionary_id,NULL,e.id FROM entries e WHERE e.dictionary_id IS NOT NULL
  UNION ALL SELECT DISTINCT 'collection',li.list_id,'curated',li.word_id
   FROM public.word_list_items li JOIN entries e ON e.id=li.word_id
   JOIN catalog c ON c.id=li.list_id
  UNION ALL SELECT DISTINCT 'collection',li.list_id,'user',li.word_id
   FROM public.user_word_list_items li JOIN public.user_word_lists l ON l.id=li.list_id AND l.user_id=principal
   JOIN entries e ON e.id=li.word_id
 ), totals AS (
  SELECT m.kind,m.id,m.list_type,count(*)::integer AS total,
   (count(*) FILTER (WHERE c.started))::integer AS started,COALESCE(sum(c.due),0)::integer AS due
  FROM members m LEFT JOIN card_state c ON c.entry_id=m.entry_id GROUP BY m.kind,m.id,m.list_type
 ), named AS (
  SELECT t.*,COALESCE(r.name,cl.name,ul.name) AS name,r.kind AS dictionary_kind,
   CASE t.kind WHEN 'all' THEN 0 WHEN 'dictionary' THEN 1 ELSE 2 END AS rank,cl.sort_order
  FROM totals t
  LEFT JOIN readable r ON t.kind='dictionary' AND r.id=t.id
  LEFT JOIN public.word_lists cl ON t.kind='collection' AND t.list_type='curated' AND cl.id=t.id
  LEFT JOIN public.user_word_lists ul ON t.kind='collection' AND t.list_type='user' AND ul.id=t.id AND ul.user_id=principal
 )
 SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kind',n.kind,'id',n.id,'listType',n.list_type,
   'name',n.name,'personal',CASE WHEN n.kind='dictionary' THEN n.dictionary_kind='user' WHEN n.kind='collection' THEN n.list_type='user' END,
   'total',n.total,'started',n.started,'due',n.due))
   ORDER BY n.rank,n.list_type NULLS FIRST,n.sort_order NULLS LAST,lower(n.name),n.id),'[]'::jsonb)
 INTO v_materials FROM (SELECT * FROM named WHERE kind='all' OR name IS NOT NULL
  ORDER BY rank,list_type NULLS FIRST,sort_order NULLS LAST,lower(name),id LIMIT 201) n;
 IF NOT v_materials @> '[{"kind":"all"}]'::jsonb THEN
  v_materials := jsonb_build_array(jsonb_build_object('kind','all','total',0,'started',0,'due',0))||v_materials;
 END IF;
 RETURN jsonb_build_object('languageCode',p_language_code,'materials',v_materials);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_word_progress_v1(p_language_code text, p_list_ids uuid[], p_entry_id uuid DEFAULT NULL::uuid, p_topic_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  principal uuid := (SELECT auth.uid());
  threshold numeric;
  preferences jsonb;
  starters uuid[];
  result jsonb;
BEGIN
  IF principal IS NULL OR NOT private.api_session_allowed_v1(true)
    OR NOT COALESCE(private.admission_allowed(principal), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  IF p_language_code IS NULL OR p_language_code !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'
    OR p_list_ids IS NULL THEN
    RAISE EXCEPTION 'invalid_word_progress_scope' USING ERRCODE = '22023';
  END IF;

  SELECT graduation_threshold INTO threshold FROM public.training_scenarios
  WHERE id = 'understanding';
  IF threshold IS NULL THEN RAISE EXCEPTION 'word_progress_threshold_unavailable'; END IF;

  SELECT material_preferences INTO preferences FROM public.user_settings WHERE user_id = principal;
  IF COALESCE(preferences->'learningLanguages', '[]'::jsonb) <> '[]'::jsonb
    AND NOT (preferences->'learningLanguages' @>
      jsonb_build_array(jsonb_build_object('code', p_language_code, 'paused', false))) THEN
    RETURN '[]'::jsonb;
  END IF;
  starters := private.free_training_collections_v2(principal);

  WITH memberships AS (
    SELECT i.word_id, i.list_id, i.rank, NULL::timestamptz AS added_at, NULL::text AS name
    FROM private.enabled_training_catalog_v1(principal, p_language_code, p_list_ids, starters,
      COALESCE(preferences->'disabledDictionaryIds', '[]'::jsonb)) c
    JOIN public.word_list_items i ON i.list_id = c.id
    WHERE p_entry_id IS NULL OR i.word_id = p_entry_id
    UNION ALL
    SELECT i.word_id, i.list_id, NULL, i.added_at, l.name
    FROM public.user_word_lists l
    JOIN public.user_word_list_items i ON i.list_id = l.id
    WHERE l.user_id = principal AND (p_entry_id IS NULL OR i.word_id = p_entry_id)
  ), grouped AS MATERIALIZED (
    SELECT m.word_id, array_agg(m.list_id ORDER BY m.list_id) AS lists,
      COALESCE(jsonb_agg(jsonb_build_object('id', m.list_id, 'name', m.name) ORDER BY m.list_id)
        FILTER (WHERE m.name IS NOT NULL), '[]'::jsonb) AS personal,
      min(m.rank) FILTER (WHERE m.list_id = p_topic_id) AS topic_rank,
      max(m.added_at) FILTER (WHERE m.list_id = p_topic_id) AS topic_added
    FROM memberships m GROUP BY m.word_id
  ), candidates AS MATERIALIZED (
    SELECT e.id, e.dictionary_id
    FROM grouped g JOIN private.active_word_entries e ON e.id = g.word_id
    WHERE e.language_code = p_language_code
      AND NOT private.is_pointer_only_dictionary_entry_v1(e.raw)
      AND NOT private.dictionary_entry_reference_only_v1(e.management_kind, e.raw)
      AND (starters IS NULL OR e.id IN (
        SELECT entry_id FROM private.free_training_entries_v2(principal, starters, p_entry_id)
      ))
  ), sources AS MATERIALIZED (
    -- Resolve publication, reading entitlements and disabled sources once per
    -- dictionary. Borrowed private entries still need a live entry-level grant.
    SELECT d.id, d.kind, d.owner_user_id
    FROM public.dictionaries d
    WHERE d.id IN (SELECT dictionary_id FROM candidates) AND d.language_code = p_language_code
      AND NOT (COALESCE(preferences->'disabledDictionaryIds', '[]'::jsonb) ? d.id::text)
      AND (d.kind = 'user' OR (public.can_browse_dictionary(principal, d.id)
        AND public.can_access_dictionary(principal, d.id, 'read')))
  ), visible AS MATERIALIZED (
    SELECT c.id FROM candidates c LEFT JOIN sources d ON d.id = c.dictionary_id
    WHERE c.dictionary_id IS NULL OR d.kind <> 'user' OR d.owner_user_id = principal
      OR (d.kind = 'user' AND private.can_read_shared_author_entry_v1(principal, c.id))
  ), directions AS (
    SELECT v.id, mode.card_type_id,
      private.word_progress_direction_v1(k.id IS NOT NULL, s.fsrs_enabled, s.hidden,
        s.fsrs_stability, threshold) AS state
    FROM visible v CROSS JOIN (VALUES ('word-to-definition'), ('definition-to-word')) mode(card_type_id)
    LEFT JOIN public.user_card_status s ON s.user_id = principal AND s.entry_id = v.id
      AND s.card_type_id = mode.card_type_id
    LEFT JOIN public.user_card_known_marks k ON k.user_id = principal AND k.entry_id = v.id
      AND k.card_type_id = mode.card_type_id AND k.cleared_at IS NULL
  ), progress AS (
    SELECT id, max(state) FILTER (WHERE card_type_id = 'word-to-definition') AS direct,
      max(state) FILTER (WHERE card_type_id = 'definition-to-word') AS reverse
    FROM directions GROUP BY id
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('id', p.id, 'direct', p.direct, 'reverse', p.reverse,
      'lists', g.lists, 'personalLists', g.personal)
    || CASE WHEN detail.id IS NOT NULL THEN jsonb_build_object(
      'word', detail.headword, 'definition', COALESCE(
        NULLIF(btrim(detail.raw#>>'{meanings,0,definition}'), ''), detail.raw->>'definition', ''))
      ELSE '{}'::jsonb END
    ORDER BY (detail.id IS NOT NULL) DESC, g.topic_rank, g.topic_added DESC NULLS LAST, p.id
  ), '[]'::jsonb) INTO result
  FROM progress p JOIN grouped g ON g.word_id = p.id
  LEFT JOIN private.active_word_entries detail ON detail.id = p.id
    AND (p_entry_id IS NOT NULL OR p_topic_id = ANY(g.lists));
  RETURN result;
END;
$function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
