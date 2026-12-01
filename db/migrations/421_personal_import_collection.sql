BEGIN;
CREATE TABLE private.personal_import_collections (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  import_id uuid NOT NULL,
  language_code text NOT NULL,
  source_spec jsonb NOT NULL,
  collection_id uuid UNIQUE REFERENCES public.user_word_lists(id) ON DELETE SET NULL,
  PRIMARY KEY(owner_id, import_id)
);
CREATE TABLE private.personal_import_labels (
  owner_id uuid NOT NULL,
  tag text NOT NULL CHECK (tag IN ('text','web','video','subtitles','youtube')),
  label_id uuid NOT NULL,
  PRIMARY KEY(owner_id, tag),
  FOREIGN KEY(owner_id, label_id) REFERENCES private.collection_labels(user_id,id) ON DELETE CASCADE
);
-- Keep provenance even if a member is moved, a source label is renamed, or the word is deleted.
CREATE TABLE private.personal_import_items (
  owner_id uuid NOT NULL,
  import_id uuid NOT NULL,
  item_key text NOT NULL,
  entry_id uuid REFERENCES public.word_entries(id) ON DELETE SET NULL,
  request_id uuid NOT NULL,
  label_ids uuid[] NOT NULL,
  label_names text[] NOT NULL,
  PRIMARY KEY(owner_id,import_id,item_key),
  FOREIGN KEY(owner_id,import_id) REFERENCES private.personal_import_collections ON DELETE CASCADE,
  FOREIGN KEY(owner_id,request_id) REFERENCES private.personal_article_save_receipts ON DELETE CASCADE
);
ALTER TABLE private.personal_import_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.personal_import_items FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.personal_import_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.personal_import_labels ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.personal_import_collections, private.personal_import_labels FROM PUBLIC, anon, authenticated, service_role;

-- Called with the author's sharing admission, collection row and catalog locked.
-- Keep existing assignments, and never adopt a user's unrelated same-name group.
CREATE FUNCTION private.assign_personal_import_labels_v1(principal uuid, collection uuid, tags text[])
RETURNS uuid[] LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  tag_name text;
  label uuid;
  assigned uuid[] := '{}';
  desired uuid[];
  rev integer;
BEGIN
  INSERT INTO private.collection_label_catalogs(user_id) VALUES(principal) ON CONFLICT DO NOTHING;
  SELECT revision INTO rev FROM private.collection_label_catalogs WHERE user_id=principal FOR UPDATE NOWAIT;
  IF EXISTS(SELECT 1 FROM private.collection_sharing_roots
      WHERE owner_user_id=principal AND collection_id=collection AND is_open)
    OR EXISTS(SELECT 1 FROM private.label_sharing_roots r
      CROSS JOIN LATERAL private.label_subtree_owned_collections_v1(principal,r.label_id) c
      WHERE r.owner_user_id=principal AND r.is_open AND c.collection_id=collection) THEN
    RAISE EXCEPTION 'import_collection_shared' USING ERRCODE='PT409';
  END IF;
  FOREACH tag_name IN ARRAY tags LOOP
    SELECT l.id INTO label FROM private.personal_import_labels m
      JOIN private.collection_labels l ON l.user_id=m.owner_id AND l.id=m.label_id
      WHERE m.owner_id=principal AND m.tag=tag_name AND l.name=tag_name AND l.parent_id IS NULL
        AND NOT EXISTS(SELECT 1 FROM private.label_sharing_roots r WHERE r.label_id=l.id AND r.is_open);
    IF NOT FOUND THEN
      label := gen_random_uuid();
      PERFORM private.mutate_collection_labels_core_v1(principal,rev,
        jsonb_build_object('type','create','id',label,'name',tag_name,'description','2000NL · ' || tag_name));
      SELECT revision INTO rev FROM private.collection_label_catalogs WHERE user_id=principal;
      INSERT INTO private.personal_import_labels VALUES(principal,tag_name,label)
        ON CONFLICT(owner_id,tag) DO UPDATE SET label_id=excluded.label_id;
    END IF;
    assigned := array_append(assigned,label);
  END LOOP;
  SELECT array_agg(DISTINCT id ORDER BY id) INTO desired FROM (
    SELECT label_id AS id FROM private.collection_label_assignments WHERE user_id=principal AND collection_id=collection
    UNION ALL SELECT unnest(assigned)
  ) labels;
  PERFORM private.mutate_collection_labels_core_v1(principal,rev,
    jsonb_build_object('type','set-collection-labels','collection_id',collection,'label_ids',desired));
  RETURN assigned;
END;
$$;
REVOKE ALL ON FUNCTION private.assign_personal_import_labels_v1(uuid,uuid,text[]) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.save_imported_personal_article_v1(p_request_id uuid, p_expected_revision text,
  p_language text, p_headword text, p_part text, p_senses jsonb, p_anchor uuid, p_header jsonb, p_import jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  principal uuid := auth.uid();
  batch uuid;
  spec jsonb;
  binding private.personal_import_collections%ROWTYPE;
  collection uuid;
  item_key_value text;
  requested_name text;
  actual_name text;
  suffix integer := 1;
  tags text[];
  label_ids uuid[];
  saved jsonb;
  replay boolean;
  previous private.personal_import_items%ROWTYPE;
  details jsonb;
BEGIN
  IF NOT private.api_session_allowed_v1(true) OR NOT coalesce(private.admission_allowed(principal),false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;
  IF p_request_id IS NULL OR jsonb_typeof(p_import) IS DISTINCT FROM 'object'
    OR octet_length(p_import::text)>8192 OR jsonb_typeof(p_header) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_senses) IS DISTINCT FROM 'array' OR jsonb_array_length(p_senses)<>1
    OR (p_senses->0->>'entryId') IS NOT NULL
    OR NOT (p_import ?& ARRAY['importId','itemKey','name','source'])
    OR (p_import - ARRAY['importId','itemKey','name','source','platform','materialTitle','url'])<>'{}'::jsonb
    OR EXISTS(SELECT 1 FROM jsonb_each(p_import) WHERE jsonb_typeof(value)<>'string')
    OR (p_import->>'importId') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
    OR length(btrim(p_import->>'itemKey')) NOT BETWEEN 1 AND 300
    OR length(btrim(p_import->>'name')) NOT BETWEEN 1 AND 120
    OR (p_import->>'source') NOT IN ('text','web','subtitles')
    OR (p_import ? 'platform' AND ((p_import->>'platform') <> 'youtube' OR (p_import->>'source') <> 'subtitles'))
    OR (p_import ? 'materialTitle' AND length(btrim(p_import->>'materialTitle')) NOT BETWEEN 1 AND 300)
    OR (p_import ? 'url' AND ((p_import->>'source') <> 'web' OR length(p_import->>'url')>2048
      OR (p_import->>'url') !~ '^https?://[^/@?#[:space:]]+(/[^?#[:space:]]*)?$')) THEN
    RAISE EXCEPTION 'invalid_personal_import' USING ERRCODE='22023';
  END IF;
  batch := (p_import->>'importId')::uuid;
  item_key_value := normalize(lower(btrim(p_import->>'itemKey')), NFC);
  requested_name := btrim(p_import->>'name');
  spec := (p_import - ARRAY['importId','itemKey']) || jsonb_build_object('name',requested_name);
  tags := CASE p_import->>'source' WHEN 'subtitles' THEN ARRAY['video','subtitles']
    ELSE ARRAY[p_import->>'source'] END;
  IF p_import ? 'platform' THEN tags := array_append(tags,'youtube'); END IF;

  PERFORM private.lock_sharing_author_scope_v1(principal,true);
  PERFORM pg_advisory_xact_lock(hashtextextended(principal::text || ':' || p_request_id::text,412));
  SELECT EXISTS(SELECT 1 FROM private.personal_article_save_receipts
    WHERE user_id=principal AND request_id=p_request_id) INTO replay;
  IF NOT replay THEN
    SELECT * INTO previous FROM private.personal_import_items
      WHERE owner_id=principal AND import_id=batch AND item_key=item_key_value;
    IF FOUND THEN
      SELECT collection_id INTO collection FROM private.personal_import_collections
        WHERE owner_id=principal AND import_id=batch;
      IF previous.entry_id IS NULL OR collection IS NULL THEN
        RAISE EXCEPTION 'personal_import_item_changed' USING ERRCODE='PT409',
          DETAIL=jsonb_build_object('entryId',previous.entry_id,'collectionId',collection)::text;
      END IF;
      -- Reuse the canonical writer's fingerprint check on this new recovery receipt.
      -- A differing payload rolls back the alias and requires an explicit user decision.
      INSERT INTO private.personal_article_save_receipts(user_id,request_id,payload_hash,result)
        SELECT principal,p_request_id,r.payload_hash,r.result FROM private.personal_article_save_receipts r
        WHERE r.user_id=principal AND r.request_id=previous.request_id;
      BEGIN
        RETURN public.save_personal_article_v2(p_request_id,p_expected_revision,p_language,p_headword,p_part,
          p_senses,p_anchor,p_header || jsonb_build_object('assistantImport',p_import));
      EXCEPTION WHEN SQLSTATE 'PT409' THEN
        RAISE EXCEPTION 'personal_import_item_changed' USING ERRCODE='PT409',
          DETAIL=jsonb_build_object('entryId',previous.entry_id,'collectionId',collection)::text;
      END;
    END IF;
  END IF;
  -- The existing writer binds the complete request, including the import destination,
  -- and persists the article receipt in this transaction. Ordinary saves keep their original contract.
  saved := public.save_personal_article_v2(p_request_id,p_expected_revision,p_language,p_headword,p_part,
    p_senses,p_anchor,p_header || jsonb_build_object('assistantImport',p_import));
  IF replay THEN
    IF NOT (saved ? 'importCollection') THEN
      RAISE EXCEPTION 'personal_article_request_mismatch' USING ERRCODE='PT409';
    END IF;
    RETURN saved;
  END IF;

  SELECT * INTO binding FROM private.personal_import_collections WHERE owner_id=principal AND import_id=batch;
  IF FOUND THEN
    IF binding.language_code IS DISTINCT FROM p_language OR binding.source_spec IS DISTINCT FROM spec THEN
      RAISE EXCEPTION 'personal_import_changed' USING ERRCODE='PT409';
    END IF;
    SELECT id,name INTO collection,actual_name FROM public.user_word_lists
      WHERE user_id=principal AND id=binding.collection_id AND language_code=p_language FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'import_collection_unavailable' USING ERRCODE='PT409'; END IF;
  ELSE
    actual_name := requested_name;
    LOOP
      IF NOT EXISTS(SELECT 1 FROM public.user_word_lists WHERE user_id=principal AND name=actual_name) THEN
        BEGIN
          collection := (public.create_user_word_list(principal,actual_name,NULL,p_language,p_language)->>'id')::uuid;
          EXIT;
        EXCEPTION WHEN raise_exception THEN
          IF SQLERRM <> 'duplicate_user_list' THEN RAISE; END IF;
        END;
      END IF;
      suffix := suffix + 1;
      actual_name := left(requested_name,120-length(suffix::text)-3) || ' (' || suffix || ')';
    END LOOP;
    details := jsonb_strip_nulls(jsonb_build_object(
      'materialKind',CASE p_import->>'source' WHEN 'web' THEN 'article' WHEN 'subtitles' THEN 'video' ELSE 'text' END,
      'originKind',CASE WHEN p_import->>'source'='web' THEN 'web' ELSE p_import->>'platform' END,
      'materialTitle',p_import->>'materialTitle','url',p_import->>'url'));
    PERFORM public.update_collection_details_v1(collection,'0',jsonb_build_object('source',details));
    INSERT INTO private.personal_import_collections VALUES(principal,batch,p_language,spec,collection);
  END IF;
  label_ids := private.assign_personal_import_labels_v1(principal,collection,tags);
  PERFORM public.add_entry_to_user_list(principal,collection,(saved#>>'{ids,0}')::uuid);
  saved := saved || jsonb_build_object('importCollection',jsonb_build_object('id',collection,'name',actual_name,'labelIds',label_ids,'labelNames',tags));
  INSERT INTO private.personal_import_items VALUES(principal,batch,item_key_value,(saved#>>'{ids,0}')::uuid,p_request_id,label_ids,tags);
  UPDATE private.personal_article_save_receipts SET result=saved WHERE user_id=principal AND request_id=p_request_id;
  RETURN saved;
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'personal_import_changed' USING ERRCODE='PT409';
END;
$$;
REVOKE ALL ON FUNCTION public.save_imported_personal_article_v1(uuid,text,text,text,text,jsonb,uuid,jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_imported_personal_article_v1(uuid,text,text,text,text,jsonb,uuid,jsonb,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
