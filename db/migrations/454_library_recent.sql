BEGIN;

-- Imported dictionary refreshes and repetition events are not personal edits.
-- Retain only the last author edit. Creation and list membership already have dates.
CREATE TABLE private.library_author_edits (
  entry_id uuid PRIMARY KEY REFERENCES public.word_entries(id) ON DELETE CASCADE,
  edited_at timestamptz NOT NULL
);
REVOKE ALL ON private.library_author_edits FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION private.library_author_edit_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO private.library_author_edits(entry_id,edited_at) VALUES (NEW.id,clock_timestamp())
  ON CONFLICT (entry_id) DO UPDATE SET edited_at=EXCLUDED.edited_at;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.library_author_edit_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER library_author_edit AFTER UPDATE ON public.word_entries
  FOR EACH ROW WHEN (NEW.management_kind='user' AND NEW.content_version IS DISTINCT FROM OLD.content_version)
  EXECUTE FUNCTION private.library_author_edit_v1();

-- A stable rank across all of this reader's actions can be used in the existing
-- integer page keys. Entries with no action share the final alphabetical tier.
CREATE FUNCTION private.library_recent_ranks_v1(principal uuid)
RETURNS TABLE(entry_id uuid,sort_rank integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH actions AS (
    SELECT e.id, greatest(e.created_at, edit.edited_at) AS changed
    FROM public.dictionaries d JOIN private.active_word_entries e ON e.dictionary_id=d.id
    LEFT JOIN private.library_author_edits edit ON edit.entry_id=e.id
    WHERE d.kind='user' AND d.owner_user_id=principal
    UNION ALL
    SELECT i.word_id,i.added_at
    FROM public.user_word_lists l JOIN public.user_word_list_items i ON i.list_id=l.id
    WHERE l.user_id=principal
  )
  SELECT a.id, dense_rank() OVER (ORDER BY max(a.changed) DESC NULLS LAST)::integer
  FROM actions a GROUP BY a.id
$$;
REVOKE ALL ON FUNCTION private.library_recent_ranks_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.library_entry_order_ranks_v2(p_entry_ids uuid[],p_sort text,principal uuid)
RETURNS TABLE(entry_id uuid,sort_rank integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_sort='recent' THEN
    RETURN QUERY SELECT candidate.id,coalesce(r.sort_rank,2147483647)
      FROM (SELECT DISTINCT unnest(p_entry_ids) id) candidate
      LEFT JOIN private.library_recent_ranks_v1(principal) r ON r.entry_id=candidate.id;
  ELSE
    RETURN QUERY SELECT * FROM private.library_entry_order_ranks_v1(p_entry_ids,p_sort);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.library_entry_order_ranks_v2(uuid[],text,uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Preserve the access, filtering, grouping and paging logic of the existing
-- readers. Bind recency only inside the candidate set, before applying LIMIT.
DO $upgrade$
DECLARE
  target regprocedure;
  body text;
  previous text;
BEGIN
  PERFORM public.similarity('', '');
  FOR target IN SELECT p.oid::regprocedure FROM pg_proc p
    WHERE p.pronamespace='private'::regnamespace AND p.proname IN (
      'lookup_platform_v2_library_browse_entries_v1','lookup_platform_v2_library_filtered_entries_base_v1',
      'lookup_platform_v2_library_material_browse_entries_v1','lookup_platform_v2_library_material_filtered_entries_base_v1',
      'search_library_headwords_v1')
  LOOP
    previous:=pg_get_functiondef(target);
    body:=replace(previous,'private.library_entry_order_ranks_v1(', 'private.library_entry_order_ranks_v2(');
    body:=replace(body,$old$p_library_selection->>'sort') ranked$old$,$new$p_library_selection->>'sort',p_user_id) ranked$new$);
    body:=replace(body,$old$IN ('spoken','written')$old$,$new$IN ('spoken','written','recent')$new$);
    IF body=previous OR body NOT LIKE '%p_user_id) ranked%' OR body NOT LIKE '%''recent''%' THEN
      RAISE EXCEPTION 'missing library order in %',target;
    END IF;
    IF body LIKE '%private.search_library_headwords_v1(%' THEN
      body:=replace(body,$old$COALESCE(private.vocabulary_order_rank_v1((v_cursor->>'entryId')::uuid,p_library_selection->>'sort'),0)$old$,
        $new$CASE WHEN p_library_selection->>'sort'='recent' THEN (v_cursor->>'recentRank')::integer
          ELSE COALESCE(private.vocabulary_order_rank_v1((v_cursor->>'entryId')::uuid,p_library_selection->>'sort'),0) END$new$);
      body:=replace(body,$old$'headwordSort', normalized_headword,$old$,$new$'headwordSort', normalized_headword,
                'recentRank', frequency_sort_rank,$new$);
      IF body NOT LIKE '%recentRank%recentRank%' THEN RAISE EXCEPTION 'missing headword cursor'; END IF;
    END IF;
    EXECUTE body;
  END LOOP;
  FOR target IN SELECT p.oid::regprocedure FROM pg_proc p
    WHERE (p.pronamespace='private'::regnamespace AND p.proname='search_library_category_pre375')
       OR (p.pronamespace='public'::regnamespace AND p.proname IN (
          'fetch_library_collection_entries','lookup_platform_v2_library_filtered_entries','lookup_platform_v2_library_material_entries'))
  LOOP
    previous:=pg_get_functiondef(target);
    body:=replace(previous,$old$IN ('alphabetical','spoken','written')$old$,$new$IN ('alphabetical','spoken','written','recent')$new$);
    IF previous=body THEN RAISE EXCEPTION 'missing sort validation in %',target; END IF;
    IF body LIKE '%FUNCTION public.fetch_library_collection_entries(%' THEN
      body:=replace(body,$old$CASE WHEN p_filters->>'sort'='alphabetical'$old$,
        $new$CASE WHEN p_filters->>'sort'='recent' THEN coalesce(recent.sort_rank,2147483647)
           WHEN p_filters->>'sort'='alphabetical'$new$);
      body:=replace(body,'w ON w.id=members.word_id',
        $new$w ON w.id=members.word_id
    LEFT JOIN private.library_recent_ranks_v1(CASE WHEN p_filters->>'sort'='recent' THEN principal END) recent ON recent.entry_id=w.id$new$);
      IF body NOT LIKE '%recent.sort_rank%recent.entry_id%' THEN RAISE EXCEPTION 'missing collection sort'; END IF;
    END IF;
    EXECUTE body;
  END LOOP;
END;
$upgrade$;

COMMIT;
