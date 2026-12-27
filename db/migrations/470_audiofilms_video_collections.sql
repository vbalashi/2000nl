BEGIN;

-- These mappings are private to the learner. Titles and channel names are
-- presentation hints, never global YouTube provenance or collection identity.
CREATE TABLE private.audiofilms_video_collections (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  video_id text NOT NULL,
  language_code text NOT NULL,
  collection_id uuid NOT NULL UNIQUE REFERENCES public.user_word_lists(id) ON DELETE CASCADE,
  initial_labels uuid[] NOT NULL,
  PRIMARY KEY (owner_id,video_id,language_code)
);
CREATE TABLE private.audiofilms_video_labels (
  owner_id uuid NOT NULL,
  source_key text NOT NULL,
  label_id uuid NOT NULL UNIQUE,
  PRIMARY KEY (owner_id,source_key),
  FOREIGN KEY (owner_id,label_id) REFERENCES private.collection_labels(user_id,id) ON DELETE CASCADE
);
-- A regular start-learning event is not a request to add a collection.
-- Keep proof of the latter even when the learner removes a word later.
CREATE TABLE private.audiofilms_video_learning_receipts (
  event_id uuid PRIMARY KEY REFERENCES public.user_card_action_events(id) ON DELETE CASCADE,
  collection_id uuid NOT NULL REFERENCES public.user_word_lists(id) ON DELETE CASCADE
);
CREATE INDEX audiofilms_video_receipts_collection ON private.audiofilms_video_learning_receipts(collection_id);
ALTER TABLE private.audiofilms_video_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.audiofilms_video_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.audiofilms_video_learning_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.audiofilms_video_collections,private.audiofilms_video_labels,private.audiofilms_video_learning_receipts
  FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;

-- Called once, with owner admission and the new collection locked. Only reuse
-- our own unmodified, private path. A shared ancestor would grant access to
-- future videos before a subscriber even opens the invitation.
CREATE FUNCTION private.assign_audiofilms_video_labels_v1(
  p_owner uuid,p_collection uuid,p_video text,p_language text,p_title text,p_channel text,p_channel_id text
) RETURNS uuid[] LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  names text[] := ARRAY['YouTube'];
  keys text[] := ARRAY['youtube'];
  parent uuid;
  label uuid;
  assigned uuid[] := '{}';
  rev integer;
BEGIN
  IF coalesce(p_channel,p_channel_id) IS NOT NULL THEN
    names := array_append(names,rtrim(left(coalesce(p_channel,p_channel_id),100)));
    keys := array_append(keys,coalesce('channel:'||p_channel_id,'author:'||p_channel));
  END IF;
  names := array_append(names,rtrim(left(p_title,100)));
  keys := array_append(keys,'video:'||p_video||':'||p_language);
  INSERT INTO private.collection_label_catalogs(user_id) VALUES(p_owner) ON CONFLICT DO NOTHING;
  SELECT revision INTO rev FROM private.collection_label_catalogs WHERE user_id=p_owner FOR UPDATE NOWAIT;
  FOR i IN 1..cardinality(names) LOOP
    SELECT l.id INTO label
    FROM private.audiofilms_video_labels m
    JOIN private.collection_labels l ON l.user_id=m.owner_id AND l.id=m.label_id
    WHERE m.owner_id=p_owner AND m.source_key=keys[i]
      AND l.name=names[i] AND l.parent_id IS NOT DISTINCT FROM parent
      AND NOT EXISTS (SELECT FROM private.label_sharing_roots r WHERE r.label_id=l.id AND r.is_open);
    IF NOT FOUND THEN
      label := gen_random_uuid();
      PERFORM private.mutate_collection_labels_core_v1(p_owner,rev,jsonb_build_object(
        'type','create','id',label,'parent_id',parent,'name',names[i],'description','AudioFilms'));
      SELECT revision INTO rev FROM private.collection_label_catalogs WHERE user_id=p_owner;
      INSERT INTO private.audiofilms_video_labels VALUES(p_owner,keys[i],label)
        ON CONFLICT (owner_id,source_key) DO UPDATE SET label_id=excluded.label_id;
    END IF;
    assigned := array_append(assigned,label);
    parent := label;
  END LOOP;
  PERFORM private.mutate_collection_labels_core_v1(p_owner,rev,jsonb_build_object(
    'type','set-collection-labels','collection_id',p_collection,'label_ids',assigned));
  RETURN assigned;
END;
$$;
REVOKE ALL ON FUNCTION private.assign_audiofilms_video_labels_v1(uuid,uuid,text,text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.start_audiofilms_video_learning_v1(
  p_user_id uuid,p_entry_id uuid,p_card_type_id text,p_client_event_id text,p_source_context jsonb,
  p_auth_kind text,p_connected_client_id text,p_video_title text,p_channel_name text,p_channel_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  principal uuid := auth.uid();
  video text := p_source_context#>>'{source,externalId}';
  lang text := p_source_context#>>'{source,languageCode}';
  title text := coalesce(nullif(btrim(p_video_title),''),video);
  channel text := nullif(btrim(p_channel_name),'');
  link text := 'https://www.youtube.com/watch?v='||video;
  provenance jsonb;
  event uuid;
  collection uuid;
  actual_name text;
  suffix integer := 1;
  labels jsonb;
  initial_labels uuid[];
BEGIN
  -- A user-supplied client id, an ordinary first-party session, and a
  -- read-only grant must never confer the Connected Client's write intent.
  IF principal IS NULL OR principal IS DISTINCT FROM p_user_id
    OR p_auth_kind IS DISTINCT FROM 'connected_client'
    OR p_connected_client_id IS NULL OR p_connected_client_id NOT IN ('audiofilms_web','audiofilms_server')
    OR NOT coalesce(private.api_session_allowed_v1(false),false)
    OR NOT coalesce(private.admission_allowed(principal),false)
    OR NOT EXISTS (
      SELECT FROM public.connected_client_sessions s
      WHERE s.auth_session_id=private.request_auth_session_id_v1() AND s.user_id=principal
        AND s.client_id=p_connected_client_id AND s.access_token_expires_at>now() AND 'platform:write'=ANY(s.scopes)
    ) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;

  IF p_card_type_id IS DISTINCT FROM 'word-to-definition'
    OR p_client_event_id IS NULL OR p_client_event_id !~ '^[A-Za-z0-9._:-]{1,128}$'
    OR p_source_context->>'contractVersion' IS DISTINCT FROM 'source-context-v2'
    OR p_source_context#>>'{source,kind}' IS DISTINCT FROM 'youtube_video'
    OR p_source_context#>>'{source,provider}' IS DISTINCT FROM 'youtube'
    OR video IS NULL OR video !~ '^[A-Za-z0-9_-]{11}$'
    OR lang IS NULL OR length(lang) NOT BETWEEN 2 AND 16
    OR length(p_video_title)>300 OR length(p_channel_name)>150
    OR title ~ '[[:cntrl:]]' OR channel ~ '[[:cntrl:]]'
    OR (p_channel_id IS NOT NULL AND p_channel_id !~ '^UC[A-Za-z0-9_-]{22}$') THEN
    RAISE EXCEPTION 'invalid_video_collection' USING ERRCODE='22023';
  END IF;

  -- Match the platform event lock, then the existing collection writer's
  -- owner/foreign-author admission order before locking any collection rows.
  PERFORM pg_advisory_xact_lock(hashtext(principal::text||':'||p_client_event_id));
  PERFORM private.lock_collection_entry_addition_v1(principal,p_entry_id);
  IF NOT EXISTS (SELECT FROM private.active_word_entries e WHERE e.id=p_entry_id AND e.language_code=lang)
    OR NOT coalesce(private.entry_access_v1(principal,p_entry_id,'train'),false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;
  provenance := public.perform_platform_card_action(
    principal,p_entry_id,p_card_type_id,'start-learning',NULL,NULL,p_client_event_id,
    jsonb_set(p_source_context,'{source}',jsonb_build_object(
      'kind','youtube_video','provider','youtube','externalId',video,'languageCode',lang,'url',link)),
    p_auth_kind,p_connected_client_id);
  event := (provenance->>'eventId')::uuid;

  SELECT l.id,l.name,m.initial_labels INTO collection,actual_name,initial_labels
  FROM private.audiofilms_video_collections m
  JOIN public.user_word_lists l ON l.user_id=m.owner_id AND l.id=m.collection_id
  WHERE m.owner_id=principal AND m.video_id=video AND m.language_code=lang
  FOR UPDATE OF l NOWAIT;
  IF provenance->>'status'='duplicate' THEN
    -- Replays never resurrect deleted collections/members or undo user edits.
    IF NOT EXISTS (SELECT FROM private.audiofilms_video_learning_receipts
      WHERE event_id=event AND collection_id=collection) THEN
      RAISE EXCEPTION 'platform_action_idempotency_conflict' USING ERRCODE='PT409';
    END IF;
  ELSE
    IF collection IS NULL THEN
      actual_name := rtrim(left(title,100));
      LOOP
        BEGIN
          collection := (public.create_user_word_list(principal,actual_name,NULL,lang,lang)->>'id')::uuid;
          EXIT;
        EXCEPTION WHEN raise_exception THEN
          IF SQLERRM <> 'duplicate_user_list' THEN RAISE; END IF;
        END;
        suffix := suffix + 1;
        actual_name := rtrim(left(title,100-length(suffix::text)-3))||' ('||suffix||')';
      END LOOP;
      PERFORM public.update_collection_details_v1(collection,'0',jsonb_build_object('source',
        jsonb_strip_nulls(jsonb_build_object('materialKind','video','originKind','youtube',
          'materialTitle',title,'creatorName',channel,'url',link))));
      initial_labels := private.assign_audiofilms_video_labels_v1(principal,collection,video,lang,title,channel,p_channel_id);
      INSERT INTO private.audiofilms_video_collections VALUES(principal,video,lang,collection,initial_labels);
    END IF;

    -- Include open links with no subscribers and any manual labels the
    -- learner assigned later. The whole start-learning transaction rolls back.
    IF EXISTS (SELECT FROM private.collection_sharing_roots r
         WHERE r.owner_user_id=principal AND r.collection_id=collection AND r.is_open)
      OR EXISTS (SELECT FROM private.label_sharing_roots r
        CROSS JOIN LATERAL private.label_subtree_owned_collections_v1(principal,r.label_id) c
        WHERE r.owner_user_id=principal AND r.is_open AND c.collection_id=collection) THEN
      RAISE EXCEPTION 'collection_audience_confirmation_required' USING ERRCODE='PT409';
    END IF;
    PERFORM public.add_entry_to_user_list(principal,collection,p_entry_id);
    INSERT INTO private.audiofilms_video_learning_receipts VALUES(event,collection);
  END IF;

  -- Do not return unrelated personal labels added after the import.
  SELECT jsonb_agg(l.name ORDER BY path.ord) INTO labels
    FROM unnest(initial_labels) WITH ORDINALITY AS path(label_id,ord)
    JOIN private.collection_label_assignments a ON a.label_id=path.label_id
    JOIN private.collection_labels l ON l.user_id=a.user_id AND l.id=a.label_id
    WHERE a.user_id=principal AND a.collection_id=collection;
  RETURN jsonb_build_object('provenance',provenance,'collection',
    jsonb_build_object('id',collection,'name',actual_name,'labelNames',coalesce(labels,'[]'::jsonb)));
EXCEPTION
  WHEN lock_not_available OR serialization_failure THEN
    IF SQLERRM='collection_audience_confirmation_required' THEN RAISE; END IF;
    RAISE EXCEPTION 'video_collection_unavailable' USING ERRCODE='PT409';
  WHEN raise_exception THEN
    IF SQLERRM NOT IN ('label_catalog_limit','label_catalog_conflict') THEN RAISE; END IF;
    RAISE EXCEPTION 'video_collection_unavailable' USING ERRCODE='PT409';
END;
$$;
REVOKE ALL ON FUNCTION public.start_audiofilms_video_learning_v1(uuid,uuid,text,text,jsonb,text,text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.start_audiofilms_video_learning_v1(uuid,uuid,text,text,jsonb,text,text,text,text,text) TO authenticated;

-- Opening an older video must not depend on its first start-learning event
-- still being in the activity page. Only return current names of owned lists.
CREATE FUNCTION public.get_audiofilms_video_collections_v1(
  p_user_id uuid,p_connected_client_id text,p_video_id text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  principal uuid := auth.uid();
BEGIN
  IF principal IS NULL OR principal IS DISTINCT FROM p_user_id
    OR p_connected_client_id IS NULL OR p_connected_client_id NOT IN ('audiofilms_web','audiofilms_server')
    OR NOT coalesce(private.api_session_allowed_v1(false),false)
    OR NOT coalesce(private.admission_allowed(principal),false)
    OR NOT EXISTS (
      SELECT FROM public.connected_client_sessions s
      WHERE s.auth_session_id=private.request_auth_session_id_v1() AND s.user_id=principal
        AND s.client_id=p_connected_client_id AND s.access_token_expires_at>now() AND 'platform:read'=ANY(s.scopes)
    ) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
  END IF;
  IF p_video_id IS NULL OR p_video_id !~ '^[A-Za-z0-9_-]{11}$' THEN
    RAISE EXCEPTION 'invalid_video_collection' USING ERRCODE='22023';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',l.id,'title',l.name,'videoId',m.video_id,'languageCode',m.language_code
    ) ORDER BY m.language_code),'[]'::jsonb)
    FROM private.audiofilms_video_collections m
    JOIN public.user_word_lists l ON l.user_id=m.owner_id AND l.id=m.collection_id
    WHERE m.owner_id=principal AND m.video_id=p_video_id
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_audiofilms_video_collections_v1(uuid,text,text)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.get_audiofilms_video_collections_v1(uuid,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
