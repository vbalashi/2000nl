BEGIN;
CREATE TABLE private.assistant_collection_add_receipts (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  operation_id uuid NOT NULL,
  collection_id uuid NOT NULL,
  language_code text NOT NULL,
  entry_ids uuid[] NOT NULL,
  added_count integer NOT NULL,
  PRIMARY KEY (owner_id, operation_id)
);
REVOKE ALL ON private.assistant_collection_add_receipts FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.add_assistant_collection_meanings_v1(
  p_operation uuid, p_collection uuid, p_language text, p_entries uuid[]
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE
  learner uuid := (select auth.uid());
  saved private.assistant_collection_add_receipts%ROWTYPE;
  entries uuid[];
  meaning uuid;
  added integer := 0;
BEGIN
  IF learner IS NULL THEN RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501'; END IF;
  IF p_operation IS NULL OR p_collection IS NULL
    OR p_language IS NULL OR p_language !~ '^[a-z]{2,3}(-[a-zA-Z]+)?$'
    OR coalesce(cardinality(p_entries),0) NOT BETWEEN 1 AND 100
    OR array_position(p_entries,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_selection' USING ERRCODE='22023';
  END IF;
  SELECT array_agg(DISTINCT id ORDER BY id) INTO entries FROM unnest(p_entries) id;
  PERFORM private.lock_sharing_author_scope_v1(learner,true);
  SELECT * INTO saved FROM private.assistant_collection_add_receipts
    WHERE owner_id=learner AND operation_id=p_operation;
  IF FOUND THEN
    IF saved.collection_id <> p_collection OR saved.entry_ids <> entries OR saved.language_code <> p_language THEN
      RAISE EXCEPTION 'selection_conflict' USING ERRCODE='40001';
    END IF;
    added := saved.added_count;
  ELSE
    PERFORM 1 FROM public.user_word_lists WHERE id=p_collection AND user_id=learner FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'collection_unavailable' USING ERRCODE='42501'; END IF;
    IF EXISTS (SELECT 1 FROM private.live_collection_access_paths_v1
        WHERE owner_user_id=learner AND collection_id=p_collection) THEN
      RAISE EXCEPTION 'collection_audience_confirmation_required' USING ERRCODE='40001';
    END IF;
    FOREACH meaning IN ARRAY entries LOOP
      IF NOT EXISTS (SELECT 1 FROM private.active_word_entries WHERE id=meaning AND language_code=p_language) THEN
        RAISE EXCEPTION 'invalid_selection' USING ERRCODE='22023';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.user_word_list_items WHERE list_id=p_collection AND word_id=meaning) THEN
        PERFORM private.add_entry_to_user_list_core_v1(learner,p_collection,meaning);
        added := added + 1;
      END IF;
    END LOOP;
    INSERT INTO private.assistant_collection_add_receipts
      VALUES (learner,p_operation,p_collection,p_language,entries,added);
  END IF;
  RETURN jsonb_build_object('collectionId',p_collection,'addedCount',added,'existingCount',cardinality(entries)-added);
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'collection_changed' USING ERRCODE='40001';
END;
$$;
REVOKE ALL ON FUNCTION public.add_assistant_collection_meanings_v1(uuid,uuid,text,uuid[]) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.add_assistant_collection_meanings_v1(uuid,uuid,text,uuid[]) TO authenticated;
COMMIT;
