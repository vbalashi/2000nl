BEGIN;

CREATE OR REPLACE FUNCTION private.shared_author_entry_ids_v1(p_user_id uuid, p_entry_ids uuid[] DEFAULT NULL)
RETURNS TABLE(entry_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
  WITH scopes AS NOT MATERIALIZED (
    SELECT collection_id, owner_user_id
    FROM private.collection_access_paths_for_user_v1(p_user_id)
  ), candidates AS (
    -- Enumerate only the caller's collections when no IDs are supplied.
    SELECT item.word_id, scope.owner_user_id
    FROM scopes scope
    CROSS JOIN LATERAL (
      SELECT membership.word_id
      FROM public.user_word_list_items membership
      WHERE membership.list_id = scope.collection_id
      OFFSET 0
    ) item
    WHERE p_entry_ids IS NULL
    UNION ALL
    -- Keep the membership index lookup parameterized by the requested ID,
    -- including when the caller reuses a generic plan for different arrays.
    SELECT item.word_id, scope.owner_user_id
    FROM (SELECT DISTINCT id FROM unnest(p_entry_ids) requested(id)) requested
    CROSS JOIN LATERAL (
      SELECT membership.word_id, membership.list_id
      FROM public.user_word_list_items membership
      WHERE membership.word_id = requested.id
      OFFSET 0
    ) item
    JOIN scopes scope ON scope.collection_id = item.list_id
    WHERE p_entry_ids IS NOT NULL
  )
  SELECT DISTINCT entry.id
  FROM candidates candidate
  JOIN private.active_word_entries entry ON entry.id = candidate.word_id
  JOIN public.dictionaries dictionary ON dictionary.id = entry.dictionary_id
  WHERE dictionary.kind = 'user' AND dictionary.owner_user_id = candidate.owner_user_id
    AND entry.management_kind = 'user'
$function$;

COMMIT;
