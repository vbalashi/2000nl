BEGIN;
CREATE TABLE private.assistant_collection_receipts (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  operation_id uuid NOT NULL,
  collection_id uuid NOT NULL,
  name text NOT NULL,
  language_code text NOT NULL,
  entry_ids uuid[] NOT NULL,
  PRIMARY KEY (owner_id, operation_id)
);
REVOKE ALL ON private.assistant_collection_receipts FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.create_assistant_collection_v1(p_operation uuid, p_name text, p_language text, p_entries uuid[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE
  learner uuid := (select auth.uid());
  saved private.assistant_collection_receipts%ROWTYPE;
  collection uuid;
  meaning uuid;
BEGIN
  IF learner IS NULL THEN RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501'; END IF;
  IF p_operation IS NULL OR coalesce(length(trim(p_name)),0) NOT BETWEEN 1 AND 120
    OR p_language IS NULL OR p_language !~ '^[a-z]{2,3}(-[a-zA-Z]+)?$'
    OR coalesce(cardinality(p_entries),0) NOT BETWEEN 1 AND 10
    OR cardinality(p_entries) <> (SELECT count(DISTINCT id) FROM unnest(p_entries) id) THEN
    RAISE EXCEPTION 'invalid_selection';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(learner::text || p_operation::text,0));
  SELECT * INTO saved FROM private.assistant_collection_receipts WHERE owner_id=learner AND operation_id=p_operation;
  IF FOUND THEN
    IF saved.name <> trim(p_name) OR saved.entry_ids <> p_entries OR saved.language_code <> p_language THEN
      RAISE EXCEPTION 'selection_conflict';
    END IF;
    RETURN saved.collection_id;
  END IF;
  collection := (public.create_user_word_list(learner, trim(p_name), NULL, p_language, p_language)->>'id')::uuid;
  FOR meaning IN SELECT id FROM unnest(p_entries) id ORDER BY id LOOP
    PERFORM public.add_entry_to_user_list(learner, collection, meaning);
    IF NOT EXISTS (SELECT 1 FROM private.active_word_entries WHERE id=meaning AND language_code=p_language) THEN
      RAISE EXCEPTION 'invalid_selection';
    END IF;
  END LOOP;
  INSERT INTO private.assistant_collection_receipts VALUES(learner,p_operation,collection,trim(p_name),p_language,p_entries);
  RETURN collection;
END;
$$;
REVOKE ALL ON FUNCTION public.create_assistant_collection_v1(uuid,text,text,uuid[]) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_assistant_collection_v1(uuid,text,text,uuid[]) TO authenticated;
COMMIT;
