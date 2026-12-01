BEGIN;
CREATE FUNCTION public.library_source_keys_v1(p_language_code text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $query$
WITH RECURSIVE actor AS MATERIALIZED (
  SELECT principal.id,
    COALESCE(settings.material_preferences->'disabledDictionaryIds', '[]'::jsonb) AS disabled
  FROM (SELECT (select auth.uid()) AS id) principal
  LEFT JOIN public.user_settings settings ON settings.user_id = principal.id
  WHERE principal.id IS NOT NULL
), dictionaries AS MATERIALIZED (
  SELECT d.id, d.kind, d.owner_user_id, public.can_browse_dictionary(a.id, d.id) AS readable
  FROM public.dictionaries d CROSS JOIN actor a
  WHERE d.language_code = p_language_code
    AND (d.kind = 'user' OR NOT (a.disabled ? d.id::text))
), shared_entries AS MATERIALIZED (
  SELECT s.entry_id FROM actor a CROSS JOIN LATERAL private.shared_author_entry_ids_v1(a.id) s
), entries AS NOT MATERIALIZED (
  SELECT e.id FROM private.active_word_entries e CROSS JOIN actor a
  WHERE e.language_code = p_language_code
    AND (e.dictionary_id IN (
      SELECT d.id FROM dictionaries d WHERE (d.kind <> 'user' AND d.readable) OR (d.kind = 'user' AND d.owner_user_id = a.id)
    ) OR (e.id IN (SELECT entry_id FROM shared_entries) AND e.dictionary_id IN (SELECT id FROM dictionaries)))
), accessible_lists AS (
  SELECT l.id FROM public.user_word_lists l JOIN actor a ON l.user_id = a.id
  UNION
  SELECT path.collection_id FROM actor a CROSS JOIN LATERAL private.collection_access_paths_for_user_v1(a.id) path
), matching_lists AS MATERIALIZED (
  SELECT list.id FROM accessible_lists list CROSS JOIN LATERAL (
    SELECT 1 FROM public.user_word_list_items i
    CROSS JOIN LATERAL (SELECT 1 FROM entries e WHERE e.id = i.word_id OFFSET 0) hit
    WHERE i.list_id = list.id LIMIT 1
  ) matched
), placements AS (
  SELECT p.label_id FROM private.collection_label_assignments p JOIN actor a ON p.user_id = a.id
  JOIN matching_lists l ON l.id = p.collection_id
  UNION
  SELECT p.label_id FROM private.received_collection_label_placements p JOIN actor a ON p.user_id = a.id
  JOIN matching_lists l ON l.id = p.collection_id
), labels(id) AS (
  SELECT label_id FROM placements
  UNION
  SELECT l.parent_id FROM labels child JOIN private.collection_labels l ON l.id = child.id
  JOIN actor a ON a.id = l.user_id WHERE l.parent_id IS NOT NULL
), keys(key) AS (
  SELECT 'label:' || id FROM labels
  UNION
  SELECT 'label:' || path.label_id FROM private.live_label_sharing_collections_v1 path
  JOIN actor a ON a.id = path.user_id JOIN matching_lists l ON l.id = path.collection_id
  UNION ALL
  SELECT 'collection:' || id FROM matching_lists
  UNION ALL
  SELECT 'collection:' || list.id FROM public.word_lists list CROSS JOIN actor a
  CROSS JOIN LATERAL (SELECT 1 FROM public.word_list_items i
    CROSS JOIN LATERAL (SELECT 1 FROM entries e WHERE e.id = i.word_id OFFSET 0) hit
    WHERE i.list_id = list.id LIMIT 1) matched
  WHERE list.language_code = p_language_code
    AND private.curated_collection_in_catalog_v1(a.id, list.id)
)
SELECT COALESCE(jsonb_agg(key), '[]'::jsonb) FROM keys
$query$;
REVOKE ALL ON FUNCTION public.library_source_keys_v1(text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.library_source_keys_v1(text) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
