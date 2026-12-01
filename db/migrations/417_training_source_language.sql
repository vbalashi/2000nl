BEGIN;
CREATE FUNCTION public.training_source_keys_v1(p_language_code text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $query$
WITH RECURSIVE actor AS MATERIALIZED (
  SELECT auth.uid() AS id, private.free_training_collections_v2(auth.uid()) AS starters,
    COALESCE(settings.material_preferences->'disabledDictionaryIds', '[]'::jsonb) AS disabled
  FROM (SELECT auth.uid() AS id) principal
  LEFT JOIN public.user_settings settings ON settings.user_id = principal.id
  WHERE principal.id IS NOT NULL AND (
    COALESCE(settings.material_preferences->'learningLanguages', '[]'::jsonb) = '[]'::jsonb
    OR settings.material_preferences->'learningLanguages' @>
      jsonb_build_array(jsonb_build_object('code', p_language_code, 'paused', false))
  )
), dictionaries AS MATERIALIZED (
  SELECT d.id, d.kind, d.owner_user_id, public.can_access_dictionary(a.id, d.id, 'read') AS readable
  FROM public.dictionaries d CROSS JOIN actor a
  WHERE d.language_code = p_language_code AND NOT (a.disabled ? d.id::text)
), shared_entries AS MATERIALIZED (
  SELECT s.entry_id FROM actor a CROSS JOIN LATERAL private.shared_author_entry_ids_v1(a.id) s
), free_entries AS MATERIALIZED (
  SELECT f.entry_id FROM actor a CROSS JOIN LATERAL private.free_training_entries_v2(a.id, a.starters) f
  WHERE a.starters IS NOT NULL
), entries AS NOT MATERIALIZED (
  SELECT e.id, e.dictionary_id FROM private.active_word_entries e CROSS JOIN actor a
  WHERE e.language_code = p_language_code
    AND (e.dictionary_id IS NULL OR e.dictionary_id IN (
      SELECT d.id FROM dictionaries d WHERE (d.kind <> 'user' AND d.readable) OR d.owner_user_id = a.id
    ) OR (e.id IN (SELECT entry_id FROM shared_entries) AND e.dictionary_id IN (SELECT id FROM dictionaries)))
    AND (a.starters IS NULL OR e.id IN (SELECT entry_id FROM free_entries))
    AND NOT private.is_pointer_only_dictionary_entry_v1(e.raw)
), accessible_lists AS (
  SELECT l.id FROM public.user_word_lists l JOIN actor a ON l.user_id = a.id
  UNION
  SELECT path.collection_id FROM actor a CROSS JOIN LATERAL private.collection_access_paths_for_user_v1(a.id) path
), label_lists AS MATERIALIZED (
  -- A label uses dictionary mode. An unassigned legacy entry can qualify its
  -- collection, but cannot supply a label training. Probe membership first.

  SELECT list.id FROM accessible_lists list CROSS JOIN LATERAL (
    SELECT 1 FROM public.user_word_list_items i
    CROSS JOIN LATERAL (SELECT 1 FROM entries e WHERE e.id = i.word_id AND e.dictionary_id IS NOT NULL OFFSET 0) hit
    WHERE i.list_id = list.id LIMIT 1
  ) matched
), placements AS (
  SELECT p.label_id FROM private.collection_label_assignments p JOIN actor a ON p.user_id = a.id
  JOIN label_lists l ON l.id = p.collection_id
  UNION
  SELECT p.label_id FROM private.received_collection_label_placements p JOIN actor a ON p.user_id = a.id
  JOIN label_lists l ON l.id = p.collection_id
), labels(id) AS (
  SELECT label_id FROM placements
  UNION
  SELECT l.parent_id FROM labels child JOIN private.collection_labels l ON l.id = child.id
  JOIN actor a ON a.id = l.user_id WHERE l.parent_id IS NOT NULL
), keys(key) AS (
  SELECT 'label:' || id FROM labels
  UNION
  SELECT 'label:' || path.label_id FROM private.live_label_sharing_collections_v1 path
  JOIN actor a ON a.id = path.user_id JOIN label_lists l ON l.id = path.collection_id
  UNION ALL
  SELECT 'user:' || list.id FROM accessible_lists list WHERE list.id IN (SELECT id FROM label_lists)
    OR EXISTS (SELECT FROM public.user_word_list_items i JOIN entries e ON e.id = i.word_id
      WHERE i.list_id = list.id AND e.dictionary_id IS NULL)
  UNION ALL
  SELECT 'curated:' || list.id FROM public.word_lists list CROSS JOIN actor a
  CROSS JOIN LATERAL (SELECT 1 FROM public.word_list_items i
    CROSS JOIN LATERAL (SELECT 1 FROM entries e WHERE e.id = i.word_id OFFSET 0) hit
    WHERE i.list_id = list.id LIMIT 1) matched
  WHERE list.language_code = p_language_code
    AND (a.starters IS NULL OR list.id = ANY(a.starters))
    AND private.curated_collection_in_catalog_v1(a.id, list.id)
  UNION ALL
  SELECT 'dictionary:' || d.id FROM dictionaries d CROSS JOIN actor a
  CROSS JOIN LATERAL (SELECT 1 FROM entries e WHERE e.dictionary_id = d.id LIMIT 1) matched
  WHERE (a.starters IS NULL OR (d.kind = 'user' AND d.owner_user_id = a.id))
)
SELECT COALESCE(jsonb_agg(key), '[]'::jsonb) FROM keys
$query$;
REVOKE ALL ON FUNCTION public.training_source_keys_v1(text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.training_source_keys_v1(text) TO authenticated;
-- A collection's declared primary language can differ from every surviving member.
-- Keep legacy reference lookup compatible. The picker intersects its page with the source keys.
DO $cohort$
DECLARE
  routine regprocedure;
  definition text;
  previous constant text := 'ELSE p_language_code IS NULL OR cohort.language_code=p_language_code OR
     (COALESCE(counts.language_count,0)>1 AND COALESCE(counts.item_count,0)>0) END';
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'private.training_collection_catalog_cohort_v1(uuid,text,text,uuid,text,integer,uuid[])'::regprocedure,
    'private.training_collection_catalog_cohort_v2(uuid,text,text,uuid,text,integer,uuid[],text)'::regprocedure
  ] LOOP
    definition := pg_get_functiondef(routine);
    IF strpos(definition, previous) = 0 THEN RAISE EXCEPTION 'Unexpected collection cohort'; END IF;
    EXECUTE replace(definition, previous, 'ELSE p_language_code IS NULL OR cohort.language_code=p_language_code OR COALESCE(counts.item_count,0)>0 END');
  END LOOP;
END
$cohort$;
NOTIFY pgrst, 'reload schema';
COMMIT;
