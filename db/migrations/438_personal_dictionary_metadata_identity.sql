BEGIN;

CREATE OR REPLACE FUNCTION public.admin_update_dictionary_metadata_v1(
 p_id uuid, p_expected jsonb, p_value jsonb, p_operator uuid, p_request uuid, p_ip inet, p_agent text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE d public.dictionaries%ROWTYPE; before_item jsonb; after_item jsonb;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.admin_operators WHERE user_id=p_operator AND is_active AND permissions @> ARRAY['owner']::text[]) THEN
   RETURN jsonb_build_object('error','forbidden');
 END IF;
 SELECT * INTO d FROM public.dictionaries WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','not_found'); END IF;
 before_item := jsonb_build_object('slug',d.slug,'languageCode',d.language_code,'kind',d.kind,'visibility',d.admin_visibility);
 IF p_expected IS DISTINCT FROM before_item THEN RETURN jsonb_build_object('error','conflict'); END IF;
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('error','invalid'); END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_value)) <> 4
 OR EXISTS (SELECT 1 FROM jsonb_each(p_value) AS field WHERE jsonb_typeof(field.value) <> 'string')
 OR p_value->>'slug' IS NULL
 OR (p_value->>'slug' IS DISTINCT FROM d.slug
     AND (p_value->>'slug' !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(p_value->>'slug') > 100))
 OR COALESCE(p_value->>'languageCode','') !~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$' OR length(p_value->>'languageCode') > 16
 OR COALESCE(p_value->>'kind','') NOT IN ('curated','user')
 OR COALESCE(p_value->>'visibility','') NOT IN ('system','private','shared','public') THEN RETURN jsonb_build_object('error','invalid'); END IF;
 IF NOT EXISTS (SELECT 1 FROM public.languages WHERE code=p_value->>'languageCode') THEN RETURN jsonb_build_object('error','invalid_language'); END IF;
 -- The personal writer resolves this slug by owner and language, even with no entries.
 -- Identify the canonical dictionary independently of its current kind so a
 -- previous classification error cannot allow further key or language changes.
 IF d.owner_user_id IS NOT NULL
 AND d.slug = 'user-' || replace(d.owner_user_id::text, '-', '') || '-' || d.language_code
 AND ((p_value->>'slug', p_value->>'languageCode') IS DISTINCT FROM (d.slug, d.language_code)
   OR (p_value->>'kind' IS DISTINCT FROM d.kind AND p_value->>'kind' <> 'user')) THEN
   RETURN jsonb_build_object('error','personal_dictionary_identity');
 END IF;
 IF p_value->>'kind' = 'user' AND d.kind <> 'user' AND d.owner_user_id IS NULL THEN RETURN jsonb_build_object('error','owner_required'); END IF;
 IF (p_value->>'slug',p_value->>'languageCode',p_value->>'kind') IS DISTINCT FROM (d.slug,d.language_code,d.kind)
 AND (EXISTS(SELECT 1 FROM public.word_entries WHERE dictionary_id=p_id)
   OR EXISTS(SELECT 1 FROM public.word_forms WHERE dictionary_id=p_id)
   OR EXISTS(SELECT 1 FROM private.dictionary_import_runs WHERE dictionary_id=p_id)
   OR EXISTS(SELECT 1 FROM private.source_entry_bindings WHERE dictionary_id=p_id)) THEN
   RETURN jsonb_build_object('error','identity_in_use');
 END IF;
 UPDATE public.dictionaries SET slug=p_value->>'slug', language_code=p_value->>'languageCode',
 kind=p_value->>'kind',admin_visibility=p_value->>'visibility',updated_at=now() WHERE id=p_id;
 after_item := p_value;
 INSERT INTO public.admin_audit_events(operator_user_id,action,outcome,target_type,target_id,request_id,client_ip,user_agent,change_details)
 VALUES(p_operator,'dictionary.metadata.updated','success','dictionary',p_id::text,p_request,p_ip,left(p_agent,1024),jsonb_build_object('before',before_item,'after',after_item));
 RETURN after_item;
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('error','duplicate');
END $$;

COMMIT;
