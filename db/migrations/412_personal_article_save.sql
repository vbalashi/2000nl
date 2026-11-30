BEGIN;

CREATE TABLE private.personal_article_save_receipts (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  payload_hash bytea NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY (user_id, request_id)
);
ALTER TABLE private.personal_article_save_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.personal_article_save_receipts FROM PUBLIC, anon, authenticated, service_role;

-- The existing content_version trigger covers header, raw content and ordinal
-- edits, including the legacy single-entry writers. Membership and its order
-- also participate. Authorize the anchor and assemble the entire projection
-- under a single statement snapshot.
CREATE FUNCTION private.personal_article_editor_snapshot_v1(p_owner uuid, p_anchor uuid, p_include_entries boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  WITH article AS (
    SELECT a.id, a.dictionary_id
    FROM private.article_members_v1 a
    JOIN private.active_word_entries anchor ON anchor.id = a.singleton_entry_id
    JOIN public.dictionaries d ON d.id = a.dictionary_id
    WHERE anchor.id = p_anchor AND anchor.dictionary_id = d.id
      AND a.management_kind = 'user' AND a.owner_user_id = p_owner
      AND d.kind = 'user' AND d.owner_user_id = p_owner AND d.is_editable
      AND d.schema_key = 'user-entry-v1' AND d.schema_version = 1
  )
  SELECT jsonb_build_object(
    'revision', encode(sha256(convert_to(jsonb_build_array(a.dictionary_id, a.id,
      jsonb_agg(jsonb_build_array(e.id, e.content_version) ORDER BY e.meaning_id, e.id))::text, 'UTF8')), 'hex'),
    'entries', jsonb_agg(jsonb_build_object('id', e.id, 'headword', e.headword,
      'part_of_speech', e.part_of_speech, 'gender', e.gender, 'raw', e.raw)
      ORDER BY e.meaning_id, e.id) FILTER (WHERE p_include_entries)
  )
  FROM article a
  JOIN private.article_members_v1 m ON m.id = a.id AND m.dictionary_id = a.dictionary_id
  JOIN private.active_word_entries e ON e.id = m.singleton_entry_id AND e.dictionary_id = a.dictionary_id
  WHERE m.management_kind = 'user' AND m.owner_user_id = p_owner
  GROUP BY a.dictionary_id, a.id;
$$;
REVOKE ALL ON FUNCTION private.personal_article_editor_snapshot_v1(uuid,uuid,boolean)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.read_personal_article_editor_v1(p_anchor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE principal uuid := auth.uid(); snapshot jsonb;
BEGIN
  IF NOT private.api_session_allowed_v1(true) OR NOT coalesce(private.admission_allowed(principal), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;
  snapshot := private.personal_article_editor_snapshot_v1(principal, p_anchor, true);
  IF snapshot IS NULL THEN RAISE EXCEPTION 'personal_article_unavailable' USING ERRCODE='PT404'; END IF;
  RETURN snapshot;
END;
$$;

CREATE FUNCTION public.read_personal_article_save_receipt_v1(p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE principal uuid := auth.uid();
BEGIN
  IF NOT private.api_session_allowed_v1(true) OR NOT coalesce(private.admission_allowed(principal), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;
  RETURN (SELECT result FROM private.personal_article_save_receipts
    WHERE user_id = principal AND request_id = p_request_id);
END;
$$;

-- Both API versions delegate to this writer. The v1 facade keeps its original
-- article-wide header behavior for existing applications.
CREATE FUNCTION private.write_personal_article_v2(p_language text,p_headword text,p_part text,p_senses jsonb,
  p_anchor uuid,p_header jsonb,p_header_changes text[])
RETURNS uuid[] LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
DECLARE principal uuid:=auth.uid(); dict uuid; article uuid; item jsonb; entry uuid; ids uuid[]:='{}';
  payload jsonb; original jsonb; next_number integer; fields jsonb; content jsonb; member_count integer; before_number integer; noun_article text; article_kind text; invalid_header boolean;
  input_word text; input_part text; input_gender text; input_kind text;
BEGIN
  IF principal IS NULL THEN RAISE EXCEPTION 'unauthorized'; END IF;
  IF nullif(trim(p_headword),'') IS NULL OR length(p_headword)>300 OR jsonb_typeof(p_senses) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_senses) NOT BETWEEN 1 AND 50 OR octet_length(p_senses::text)>262144 THEN RAISE EXCEPTION 'invalid_user_entry'; END IF;
  IF p_anchor IS NULL THEN
    dict:=public.ensure_user_dictionary(principal,p_language,'My dictionary');
  ELSE
    SELECT g.dictionary_id INTO STRICT dict FROM private.article_members_v1 g
      JOIN private.active_word_entries e ON e.id=g.singleton_entry_id
      WHERE e.id=p_anchor AND e.language_code=p_language AND g.owner_user_id=principal;
  END IF;
  PERFORM public.assert_editable_user_dictionary(principal,dict);
  PERFORM pg_advisory_xact_lock(hashtextextended(dict::text,396));
  IF p_anchor IS NOT NULL THEN
    SELECT m.id,e.gender,e.raw->>'personalKind' INTO STRICT article,noun_article,article_kind
    FROM private.article_members_v1 m JOIN private.active_word_entries e ON e.id=m.singleton_entry_id WHERE e.id=p_anchor;
  END IF;
  IF jsonb_typeof(p_header) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_personal_header'; END IF;
  IF p_header ? 'article' THEN noun_article:=p_header->>'article'; END IF;
  IF p_header ? 'kind' THEN article_kind:=p_header->>'kind'; END IF;
  IF noun_article IS NOT NULL AND (noun_article NOT IN ('de','het') OR p_language<>'nl' OR coalesce(p_part,'') NOT IN ('zn','noun'))
    THEN RAISE EXCEPTION 'invalid_noun_article'; END IF;
  article_kind:=coalesce(article_kind,'word');
  IF article_kind NOT IN ('word','expression') OR (article_kind='expression' AND (p_part IS NOT NULL OR noun_article IS NOT NULL)) THEN RAISE EXCEPTION 'invalid_personal_kind'; END IF;
  FOREACH entry IN ARRAY ARRAY(SELECT (s->>'entryId')::uuid FROM jsonb_array_elements(p_senses) s WHERE s->>'entryId' IS NOT NULL) LOOP
    IF article IS NULL OR NOT EXISTS(SELECT 1 FROM private.article_members_v1 m JOIN private.active_word_entries e ON e.id=m.singleton_entry_id
      WHERE e.id=entry AND m.dictionary_id=dict AND m.id=article AND m.owner_user_id=principal) THEN RAISE EXCEPTION 'entry_not_accessible'; END IF;
  END LOOP;
  -- Legacy saves request every header property. The versioned editor requests
  -- just the properties the learner changed, preserving mixed parts of speech
  -- or genders that can legitimately coexist after a meaning is regrouped.
  IF article IS NOT NULL AND cardinality(p_header_changes) > 0 THEN
    SELECT coalesce(max(meaning_id),0) INTO next_number FROM public.word_entries
      WHERE dictionary_id=dict AND language_code=p_language AND headword=trim(p_headword);
    WITH proposed AS MATERIALIZED (
      SELECT e.id, e.meaning_id, e.headword AS old_word, e.part_of_speech AS old_part, e.gender AS old_gender,
        coalesce(e.raw->>'personalKind','word') AS old_kind,
        CASE WHEN 'headword'=ANY(p_header_changes) THEN trim(p_headword) ELSE e.headword END AS word,
        CASE WHEN 'part'=ANY(p_header_changes) THEN p_part ELSE e.part_of_speech END AS part,
        CASE WHEN 'gender'=ANY(p_header_changes) THEN noun_article ELSE e.gender END AS gender,
        CASE WHEN 'kind'=ANY(p_header_changes) THEN article_kind ELSE coalesce(e.raw->>'personalKind','word') END AS kind
      FROM private.article_members_v1 m JOIN private.active_word_entries e ON e.id=m.singleton_entry_id
      WHERE m.id=article AND m.dictionary_id=dict AND m.owner_user_id=principal
    ), renamed AS (
      SELECT id, next_number + row_number() OVER (ORDER BY meaning_id,id) AS new_number
      FROM proposed WHERE old_word IS DISTINCT FROM word
    ), changed AS (
      UPDATE public.word_entries e SET
        headword=h.word, meaning_id=coalesce(r.new_number,h.meaning_id), part_of_speech=h.part, gender=h.gender,
        raw=(e.raw-'headword'-'partOfSpeech'-'gender') || jsonb_strip_nulls(jsonb_build_object(
          'headword',h.word,'partOfSpeech',h.part,'gender',h.gender,'personalKind',h.kind))
      FROM proposed h LEFT JOIN renamed r ON r.id=h.id
      WHERE e.id=h.id AND (h.old_word,h.old_part,h.old_gender,h.old_kind)
        IS DISTINCT FROM (h.word,h.part,h.gender,h.kind)
    )
    SELECT EXISTS (SELECT 1 FROM proposed h WHERE
      (h.old_part,h.old_gender,h.old_kind) IS DISTINCT FROM (h.part,h.gender,h.kind)
      AND ((h.gender IS NOT NULL AND (h.gender NOT IN ('de','het') OR p_language<>'nl' OR coalesce(h.part,'') NOT IN ('zn','noun')))
        OR (h.kind='expression' AND (h.part IS NOT NULL OR h.gender IS NOT NULL))))
    INTO invalid_header;
    IF invalid_header THEN RAISE EXCEPTION 'personal_article_mixed_header' USING ERRCODE='PT409'; END IF;
  END IF;
  input_word := p_headword; input_part := p_part; input_gender := noun_article; input_kind := article_kind;
  FOR item IN SELECT value FROM jsonb_array_elements(p_senses) LOOP
    entry:=(item->>'entryId')::uuid;
    IF entry=ANY(ids) OR nullif(trim(item->>'definition'),'') IS NULL THEN RAISE EXCEPTION 'invalid_user_entry'; END IF;
    original:='{}';
    IF entry IS NOT NULL THEN
      SELECT e.raw,e.headword,e.part_of_speech,e.gender,coalesce(e.raw->>'personalKind','word')
        INTO STRICT original,p_headword,p_part,noun_article,article_kind
        FROM private.active_word_entries e WHERE e.id=entry FOR UPDATE;
    ELSE
      p_headword := input_word; p_part := input_part; noun_article := input_gender; article_kind := input_kind;
    END IF;
    IF original ? 'meanings' AND NOT original ? 'personalFields' THEN RAISE EXCEPTION 'rich_entry_edit_requires_content'; END IF;
    fields:=coalesce(item->'fields',original->'personalFields','[]'::jsonb);
    IF original ? 'example' AND original#>>'{example,translation}' IS NOT NULL AND NOT original ? 'personalFields' THEN
      RAISE EXCEPTION 'rich_entry_edit_requires_content';
    END IF;
    payload:=original||jsonb_build_object('languageCode',p_language,'headword',trim(p_headword),'partOfSpeech',p_part,'gender',noun_article,'definition',trim(item->>'definition'));
    IF original ? 'meanings' AND jsonb_array_length(original->'meanings')<>1 THEN RAISE EXCEPTION 'rich_entry_edit_requires_content'; END IF;
    content:=coalesce(original#>'{meanings,0}','{}'::jsonb)||jsonb_build_object('definition',trim(item->>'definition'));
    IF fields IS NOT NULL THEN
      IF jsonb_typeof(fields)<>'array' OR jsonb_array_length(fields)>100 THEN RAISE EXCEPTION 'invalid_fields'; END IF;
      IF EXISTS(SELECT 1 FROM jsonb_array_elements(fields) f WHERE coalesce(f->>'kind','') NOT IN ('expression','example','note','reference','synonym')
        OR jsonb_typeof(f->'text') IS DISTINCT FROM 'string' OR length(f->>'text')>8000
        OR (f ? 'children' AND (f->>'kind'<>'expression' OR jsonb_typeof(f->'children') IS DISTINCT FROM 'array'))) THEN RAISE EXCEPTION 'invalid_fields'; END IF;
      IF EXISTS(SELECT 1 FROM jsonb_array_elements(fields) f CROSS JOIN LATERAL jsonb_array_elements(f->'children') c
        WHERE coalesce(c->>'kind','') NOT IN ('example','explanation') OR jsonb_typeof(c->'text') IS DISTINCT FROM 'string'
        OR length(c->>'text')>8000 OR jsonb_array_length(f->'children')>100) THEN RAISE EXCEPTION 'invalid_fields'; END IF;
      IF EXISTS(SELECT 1 FROM jsonb_array_elements(fields) f WHERE f ? 'targetEntryId'
        AND (f->>'kind'<>'reference' OR NOT EXISTS(SELECT 1 FROM private.active_word_entries target
          WHERE target.id=(f->>'targetEntryId')::uuid AND target.language_code=p_language
            AND private.entry_access_v1(principal,target.id,'browse')))) THEN RAISE EXCEPTION 'reference_not_accessible'; END IF;
      content:=content||jsonb_build_object(
        'examples',ARRAY(SELECT f->>'text' FROM jsonb_array_elements(fields) f WHERE f->>'kind'='example'),
        'synonyms',ARRAY(SELECT f->>'text' FROM jsonb_array_elements(fields) f WHERE f->>'kind'='synonym'),
        'cross_references',ARRAY(SELECT f->>'text' FROM jsonb_array_elements(fields) f WHERE f->>'kind'='reference'),
        'idioms',ARRAY(SELECT jsonb_build_object('expression',f->>'text',
          'examples',ARRAY(SELECT c->>'text' FROM jsonb_array_elements(f->'children') c WHERE c->>'kind'='example'),
          'explanation',(SELECT string_agg(c->>'text',E'\n') FROM jsonb_array_elements(f->'children') c WHERE c->>'kind'='explanation'))
          FROM jsonb_array_elements(fields) f WHERE f->>'kind'='expression'));
      payload:=(payload-'example'-'notes')||jsonb_build_object('notes',(SELECT string_agg(f->>'text',E'\n') FROM jsonb_array_elements(fields) f WHERE f->>'kind'='note'));
    END IF;
    payload:=public.validate_user_entry_v1_payload(payload||jsonb_build_object('meanings',jsonb_build_array(content)),p_language)
      ||jsonb_strip_nulls(jsonb_build_object('personalKind',article_kind,'personalFields',coalesce(fields,original->'personalFields')));
    SELECT coalesce(max(meaning_id),0)+1 INTO next_number FROM public.word_entries WHERE dictionary_id=dict AND language_code=p_language AND headword=trim(p_headword);
    IF entry IS NULL THEN
      IF item->>'insertBeforeEntryId' IS NOT NULL THEN
        SELECT e.meaning_id INTO STRICT before_number FROM private.article_members_v1 m
        JOIN private.active_word_entries e ON e.id=m.singleton_entry_id
        WHERE m.id=article AND m.owner_user_id=principal AND e.id=(item->>'insertBeforeEntryId')::uuid;
        -- Reserve consecutive, unused ordering numbers for the moved tail.
        -- Readers use their relative order; review/collection IDs remain intact.
        WITH tail AS (
          SELECT e.id,row_number() OVER (ORDER BY e.meaning_id,e.id) AS offset_number
          FROM private.article_members_v1 m JOIN private.active_word_entries e ON e.id=m.singleton_entry_id
          WHERE m.id=article AND e.meaning_id>=before_number
        )
        UPDATE public.word_entries e SET meaning_id=next_number+tail.offset_number FROM tail WHERE e.id=tail.id;
      END IF;
      INSERT INTO public.word_entries(dictionary_id,language_code,headword,meaning_id,part_of_speech,gender,is_nt2_2000,raw)
        VALUES(dict,p_language,trim(p_headword),next_number,p_part,noun_article,false,payload) RETURNING id INTO entry;
    ELSE
      UPDATE public.word_entries SET meaning_id=CASE WHEN headword=trim(p_headword) THEN meaning_id ELSE next_number END,
        headword=trim(p_headword),part_of_speech=p_part,gender=noun_article,raw=payload WHERE id=entry;
    END IF;
    IF article IS NULL THEN SELECT id INTO STRICT article FROM private.article_members_v1 WHERE singleton_entry_id=entry; END IF;
    UPDATE private.platform_v2_headword_groups SET personal_article_id=article WHERE singleton_entry_id=entry;
    ids:=array_append(ids,entry);
  END LOOP;
  SELECT count(*) INTO member_count FROM private.article_members_v1 m JOIN private.active_word_entries e ON e.id=m.singleton_entry_id WHERE m.id=article;
  IF member_count>50 THEN RAISE EXCEPTION 'article_too_large'; END IF;
  RETURN ids;
END $$;
REVOKE ALL ON FUNCTION private.write_personal_article_v2(text,text,text,jsonb,uuid,jsonb,text[])
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.save_personal_article_v1(p_language text,p_headword text,p_part text,p_senses jsonb,
  p_anchor uuid DEFAULT NULL,p_header jsonb DEFAULT '{}')
RETURNS uuid[] LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT private.write_personal_article_v2(p_language,p_headword,p_part,p_senses,p_anchor,p_header,ARRAY['headword','part','gender','kind']);
$$;

CREATE FUNCTION public.save_personal_article_v2(p_request_id uuid, p_expected_revision text,
  p_language text, p_headword text, p_part text, p_senses jsonb, p_anchor uuid, p_header jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  principal uuid := auth.uid();
  fingerprint bytea;
  receipt private.personal_article_save_receipts%ROWTYPE;
  dict uuid;
  ids uuid[];
  snapshot jsonb;
  change_header boolean;
  header_changes text[] := '{}';
  first_entry jsonb;
  input_header jsonb := p_header;
  revision text;
  result jsonb;
BEGIN
  IF NOT private.api_session_allowed_v1(true) OR NOT coalesce(private.admission_allowed(principal), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;
  IF p_header ? 'expectedUserId' AND (p_header->>'expectedUserId') IS DISTINCT FROM principal::text THEN
    RAISE EXCEPTION 'personal_article_unavailable' USING ERRCODE='PT404';
  END IF;
  IF p_request_id IS NULL OR (p_anchor IS NULL) <> (p_expected_revision IS NULL)
    OR (p_expected_revision IS NOT NULL AND p_expected_revision !~ '^[0-9a-f]{64}$') THEN
    RAISE EXCEPTION 'invalid_personal_article_request' USING ERRCODE='22023';
  END IF;
  IF p_header ? 'changeArticleHeader' AND jsonb_typeof(p_header->'changeArticleHeader') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_personal_header' USING ERRCODE='22023';
  END IF;
  change_header := p_anchor IS NULL OR coalesce((p_header->>'changeArticleHeader')::boolean, false);
  fingerprint := sha256(convert_to(jsonb_build_array(p_expected_revision, p_language, p_headword,
    p_part, p_senses, p_anchor, p_header)::text, 'UTF8'));
  PERFORM pg_advisory_xact_lock(hashtextextended(principal::text || ':' || p_request_id::text, 412));
  SELECT * INTO receipt FROM private.personal_article_save_receipts
    WHERE user_id = principal AND request_id = p_request_id;
  IF FOUND THEN
    IF receipt.payload_hash <> fingerprint THEN
      RAISE EXCEPTION 'personal_article_request_mismatch' USING ERRCODE='PT409';
    END IF;
    RETURN receipt.result;
  END IF;

  IF p_anchor IS NOT NULL THEN
    -- Match the lock order used when a v1 creation obtains its dictionary.
    SELECT d.id INTO dict FROM private.article_members_v1 a
      JOIN public.dictionaries d ON d.id = a.dictionary_id
      WHERE a.singleton_entry_id = p_anchor AND a.owner_user_id = principal
        AND d.owner_user_id = principal
      FOR SHARE OF d;
    IF dict IS NULL THEN RAISE EXCEPTION 'personal_article_changed' USING ERRCODE='PT409'; END IF;
    -- Regroup and article saves use this dictionary lock. Old single-entry
    -- writers lock only their entry. Lock every active member before comparing
    -- to serialize with single-entry edits and archives.
    PERFORM pg_advisory_xact_lock(hashtextextended(dict::text, 396));
    PERFORM e.id FROM private.article_members_v1 a
      JOIN private.article_members_v1 m ON m.id = a.id AND m.dictionary_id = a.dictionary_id
      JOIN public.word_entries e ON e.id = m.singleton_entry_id
      WHERE a.singleton_entry_id = p_anchor AND a.dictionary_id = dict
        AND m.management_kind = 'user' AND m.owner_user_id = principal AND e.archived_at IS NULL
      ORDER BY e.id FOR UPDATE OF e;
    snapshot := private.personal_article_editor_snapshot_v1(principal, p_anchor, change_header);
    IF snapshot->>'revision' IS DISTINCT FROM p_expected_revision THEN
      RAISE EXCEPTION 'personal_article_changed' USING ERRCODE='PT409';
    END IF;
    IF change_header THEN
      -- The editor displays the first meaning in the ordered snapshot even if
      -- it was opened from a later meaning. An omitted field keeps that
      -- displayed value. An explicit JSON null clears it.
      first_entry := snapshot#>'{entries,0}';
      input_header := jsonb_build_object('article',first_entry->'gender',
        'kind',coalesce(first_entry#>>'{raw,personalKind}','word')) || p_header;
      IF trim(p_headword) IS DISTINCT FROM first_entry->>'headword' THEN header_changes := array_append(header_changes,'headword'); END IF;
      IF p_part IS DISTINCT FROM first_entry->>'part_of_speech' THEN header_changes := array_append(header_changes,'part'); END IF;
      IF input_header->>'article' IS DISTINCT FROM first_entry->>'gender' THEN header_changes := array_append(header_changes,'gender'); END IF;
      IF coalesce(input_header->>'kind','word') IS DISTINCT FROM coalesce(first_entry#>>'{raw,personalKind}','word') THEN
        header_changes := array_append(header_changes,'kind');
      END IF;
    END IF;
  END IF;

  ids := private.write_personal_article_v2(p_language, p_headword, p_part, p_senses, p_anchor, input_header, header_changes);
  revision := private.personal_article_editor_snapshot_v1(principal, ids[1], false)->>'revision';
  IF revision IS NULL THEN RAISE EXCEPTION 'personal_article_unavailable'; END IF;
  result := jsonb_build_object('ids', ids, 'revision', revision);
  INSERT INTO private.personal_article_save_receipts(user_id, request_id, payload_hash, result)
    VALUES (principal, p_request_id, fingerprint, result);
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.read_personal_article_editor_v1(uuid), public.read_personal_article_save_receipt_v1(uuid),
  public.save_personal_article_v2(uuid,text,text,text,text,jsonb,uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_personal_article_editor_v1(uuid), public.read_personal_article_save_receipt_v1(uuid),
  public.save_personal_article_v2(uuid,text,text,text,text,jsonb,uuid,jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
