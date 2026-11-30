BEGIN;

ALTER TABLE private.new_learner_defaults ADD COLUMN admin_revision bigint NOT NULL DEFAULT 0;
ALTER TABLE private.learner_feature_flags ADD COLUMN admin_revision bigint NOT NULL DEFAULT 0;
ALTER TABLE public.admin_audit_events ADD COLUMN change_details jsonb;
ALTER TABLE public.admin_audit_events DROP CONSTRAINT admin_audit_events_action_allowed;
ALTER TABLE public.admin_audit_events ADD CONSTRAINT admin_audit_events_action_allowed CHECK (
  action = ANY (ARRAY[
    'auth.sign_in','auth.sign_in_denied','auth.sign_out','access.denied',
    'dictionary.registry.read','dictionary.metadata.read','dictionary.content.read',
    'dictionary.publication.updated','dictionary.audience.updated','audit.journal.read',
    'user.registry.read','user.profile.read','admission.approve','admission.reject',
    'admission.revoke','admission.invite','admission.mode','admission.auto_approve',
    'feedback.registry.read','feedback.detail.read','operator.permissions.updated',
    'notifications.configuration.read','notifications.configuration.updated','user.access.read',
    'user.activity.read','user.testers.added','user.testers.removed',
    'user.group.added','user.group.removed','user.allowance.granted','user.premium.granted',
    'learner.configuration.read','learner.defaults.updated','learner.feature.updated','user.qa.removed'
  ]::text[])
);

-- Called only inside the service RPCs. Hold the operator row through each operation.
CREATE FUNCTION private.admin_learner_configuration_owner_v1(p_operator uuid, p_users_read boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM public.admin_operators WHERE user_id=p_operator AND is_active
    AND 'owner'=ANY(permissions) AND (NOT p_users_read OR 'users.read'=ANY(permissions))
    FOR SHARE;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION private.admin_learner_config_item_v1(p_key text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  WITH item AS (
    SELECT admin_revision, jsonb_build_object(
      'primaryLanguage', primary_language, 'languages', material_preferences->'learningLanguages',
      'translationSwipe', translation_swipe, 'audioSwipe', audio_swipe,
      'questionOnAnswer', show_question_on_answer, 'offerLanguageChoice', offer_language_choice
    ) AS value
    FROM private.new_learner_defaults WHERE p_key='registration'
    UNION ALL
    SELECT flag.admin_revision, jsonb_build_object('mode', flag.mode,
      'groupIds', COALESCE((SELECT jsonb_agg(group_id ORDER BY group_id)
        FROM private.learner_feature_groups WHERE feature_key=flag.key), '[]'),
      'userIds', COALESCE((SELECT jsonb_agg(user_id ORDER BY user_id)
        FROM private.learner_feature_users WHERE feature_key=flag.key), '[]')
    )
    FROM private.learner_feature_flags flag WHERE p_key=flag.key AND p_key<>'registration'
  )
  SELECT jsonb_build_object('value', value, 'revision', md5(admin_revision::text || ':' || value::text))
  FROM item;
$$;

CREATE FUNCTION public.admin_read_learner_config_v1(
  p_operator uuid, p_request uuid, p_ip inet, p_agent text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT private.admin_learner_configuration_owner_v1(p_operator) THEN
    RETURN jsonb_build_object('error','forbidden');
  END IF;
  INSERT INTO public.admin_audit_events(operator_user_id,action,outcome,target_type,request_id,client_ip,user_agent)
  VALUES (p_operator,'learner.configuration.read','success','learner_configuration',p_request,p_ip,p_agent);
  RETURN jsonb_build_object(
    'registration', private.admin_learner_config_item_v1('registration'),
    'flags', COALESCE((SELECT jsonb_agg(private.admin_learner_config_item_v1(key)
      || jsonb_build_object('key', key, 'editable', key='training_question_reminder') ORDER BY key)
      FROM private.learner_feature_flags), '[]'),
    'groups', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name,id)
      FROM public.dictionary_access_groups), '[]')
  );
END;
$$;

CREATE FUNCTION public.admin_save_learner_config_v1(
  p_operator uuid, p_request uuid, p_ip inet, p_agent text,
  p_key text, p_revision text, p_value jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  before_item jsonb;
  after_item jsonb;
  preferences jsonb;
  groups uuid[];
  users uuid[];
  audit_action text;
BEGIN
  IF NOT private.admin_learner_configuration_owner_v1(p_operator) THEN
    RETURN jsonb_build_object('error','forbidden');
  END IF;
  IF p_key='registration' THEN
    SELECT material_preferences INTO preferences FROM private.new_learner_defaults WHERE singleton FOR UPDATE;
    audit_action := 'learner.defaults.updated';
  ELSIF p_key='training_question_reminder' THEN
    PERFORM 1 FROM private.learner_feature_flags WHERE key=p_key FOR UPDATE;
    audit_action := 'learner.feature.updated';
  ELSE
    RETURN jsonb_build_object('error','invalid_request');
  END IF;
  before_item := private.admin_learner_config_item_v1(p_key);
  IF before_item IS NULL THEN RETURN jsonb_build_object('error','unavailable'); END IF;
  IF p_revision IS DISTINCT FROM before_item->>'revision' THEN
    RETURN jsonb_build_object('error','stale_revision');
  END IF;
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('error','invalid_request'); END IF;

  IF p_key='registration' THEN
    preferences := jsonb_set(preferences,'{learningLanguages}',COALESCE(p_value->'languages','null'::jsonb));
    IF NOT public.is_valid_account_material_preferences_v1(preferences)
      OR jsonb_typeof(p_value->'primaryLanguage') IS DISTINCT FROM 'string'
      OR NOT (preferences->'learningLanguages') @> jsonb_build_array(
        jsonb_build_object('code',p_value->>'primaryLanguage','paused',false))
      OR EXISTS (SELECT 1 FROM unnest(ARRAY['translationSwipe','audioSwipe','questionOnAnswer','offerLanguageChoice']) AS fields(field)
                 WHERE jsonb_typeof(p_value->field) IS DISTINCT FROM 'boolean') THEN
      RETURN jsonb_build_object('error','invalid_request');
    END IF;
    UPDATE private.new_learner_defaults SET primary_language=p_value->>'primaryLanguage',
      material_preferences=preferences, translation_swipe=(p_value->>'translationSwipe')::boolean,
      audio_swipe=(p_value->>'audioSwipe')::boolean, show_question_on_answer=(p_value->>'questionOnAnswer')::boolean,
      offer_language_choice=(p_value->>'offerLanguageChoice')::boolean, admin_revision=admin_revision+1 WHERE singleton;
  ELSE
    IF COALESCE(p_value->>'mode','') NOT IN ('off','targeted','all')
      OR jsonb_typeof(p_value->'groupIds') IS DISTINCT FROM 'array'
      OR jsonb_typeof(p_value->'userIds') IS DISTINCT FROM 'array' THEN
      RETURN jsonb_build_object('error','invalid_request');
    END IF;
    SELECT ARRAY(SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(p_value->'groupIds')) INTO groups;
    SELECT ARRAY(SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(p_value->'userIds')) INTO users;
    IF cardinality(groups) <> jsonb_array_length(p_value->'groupIds') OR cardinality(groups)>1000
      OR cardinality(users) <> jsonb_array_length(p_value->'userIds') OR cardinality(users)>1000
      OR array_position(groups,NULL) IS NOT NULL OR array_position(users,NULL) IS NOT NULL
      OR (p_value->>'mode'='targeted' AND cardinality(groups)+cardinality(users)=0) THEN
      RETURN jsonb_build_object('error','invalid_request');
    END IF;
    PERFORM 1 FROM public.dictionary_access_groups WHERE id=ANY(groups) ORDER BY id FOR KEY SHARE;
    IF (SELECT count(*) FROM public.dictionary_access_groups WHERE id=ANY(groups)) <> cardinality(groups) THEN
      RETURN jsonb_build_object('error','audience_unavailable');
    END IF;
    PERFORM 1 FROM auth.users u WHERE u.id=ANY(users) AND u.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.admin_operators op WHERE op.user_id=u.id OR op.email=lower(btrim(u.email)))
      ORDER BY u.id FOR KEY SHARE;
    IF (SELECT count(*) FROM auth.users u WHERE u.id=ANY(users) AND u.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.admin_operators op WHERE op.user_id=u.id OR op.email=lower(btrim(u.email))))
        <> cardinality(users) THEN
      RETURN jsonb_build_object('error','audience_unavailable');
    END IF;
    DELETE FROM private.learner_feature_groups WHERE feature_key=p_key AND group_id<>ALL(groups);
    DELETE FROM private.learner_feature_users WHERE feature_key=p_key AND user_id<>ALL(users);
    INSERT INTO private.learner_feature_groups(feature_key,group_id)
      SELECT p_key,id FROM unnest(groups) ids(id) ON CONFLICT DO NOTHING;
    INSERT INTO private.learner_feature_users(feature_key,user_id)
      SELECT p_key,id FROM unnest(users) ids(id) ON CONFLICT DO NOTHING;
    UPDATE private.learner_feature_flags SET mode=p_value->>'mode',admin_revision=admin_revision+1 WHERE key=p_key;
  END IF;
  after_item := private.admin_learner_config_item_v1(p_key);
  INSERT INTO public.admin_audit_events(operator_user_id,action,outcome,target_type,target_id,request_id,client_ip,user_agent,change_details)
  VALUES (p_operator,audit_action,'success','learner_configuration',p_key,p_request,p_ip,p_agent,
    jsonb_build_object('before',before_item,'after',after_item));
  RETURN after_item;
EXCEPTION WHEN invalid_text_representation OR check_violation OR not_null_violation THEN
  RETURN jsonb_build_object('error','invalid_request');
END;
$$;

-- Lock the Auth row in the write RPC, then recheck all eligibility inside the
-- transaction that performs the delete and writes its audit event.
CREATE FUNCTION private.admin_qa_removal_target_v1(p_user uuid)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE target_email text;
BEGIN
  -- GoTrue refuses Auth deletion for Storage owners. Full Supabase installs
  -- have this table, while plain Postgres application tests omit Storage.
  IF to_regclass('storage.objects') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM storage.objects o WHERE o.owner=p_user OR o.owner_id=p_user::text) THEN
      RETURN NULL;
    END IF;
  END IF;
  SELECT u.email INTO target_email FROM auth.users u WHERE u.id=p_user AND u.deleted_at IS NULL
    AND u.email IS NOT NULL AND u.email_confirmed_at IS NOT NULL
    AND u.raw_app_meta_data->'is_qa_test_user'='true'::jsonb
    AND NOT EXISTS (SELECT 1 FROM public.admin_operators op WHERE op.user_id=u.id OR op.email=lower(btrim(u.email)))
    AND (SELECT count(*) FROM auth.identities i WHERE i.user_id=u.id)=1
    AND EXISTS (SELECT 1 FROM public.user_settings s WHERE s.user_id=u.id AND s.subscription_tier='free')
    AND NOT EXISTS (SELECT 1 FROM private.manual_premium_grants WHERE user_id=u.id)
    AND NOT EXISTS (SELECT 1 FROM private.paddle_live_attempts WHERE user_id=u.id)
    AND NOT EXISTS (SELECT 1 FROM private.paddle_live_checkout_reservations WHERE user_id=u.id)
    AND NOT EXISTS (SELECT 1 FROM private.paddle_sandbox_attempts WHERE user_id=u.id)
    AND NOT EXISTS (SELECT 1 FROM private.collection_sharing_roots WHERE owner_user_id=u.id)
    AND NOT EXISTS (SELECT 1 FROM private.label_sharing_roots WHERE owner_user_id=u.id)
    AND NOT EXISTS (SELECT 1 FROM public.dictionaries WHERE owner_user_id=u.id)
    AND NOT EXISTS (SELECT 1 FROM public.training_run_start_receipts WHERE user_id=u.id)
    AND NOT EXISTS (SELECT 1 FROM public.training_exercise_run_start_receipts WHERE user_id=u.id)
    AND NOT EXISTS (SELECT 1 FROM public.training_sessions s
      JOIN public.training_session_members m ON m.session_id=s.id
      WHERE s.user_id=u.id AND m.consumed_at IS NOT NULL);
  RETURN target_email;
END;
$$;

CREATE FUNCTION public.admin_qa_removal_available_v1(p_operator uuid,p_user uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_operator=p_user OR NOT private.admin_learner_configuration_owner_v1(p_operator,true) THEN RETURN false; END IF;
  RETURN private.admin_qa_removal_target_v1(p_user) IS NOT NULL;
END;
$$;

CREATE FUNCTION public.admin_remove_qa_account_v1(
  p_operator uuid, p_request uuid, p_ip inet, p_agent text, p_user uuid, p_confirm_email text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  target_email text;
BEGIN
  IF p_operator=p_user OR NOT private.admin_learner_configuration_owner_v1(p_operator,true) THEN
    RETURN jsonb_build_object('error','forbidden');
  END IF;
  PERFORM 1 FROM auth.users WHERE id=p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','not_found'); END IF;
  target_email := private.admin_qa_removal_target_v1(p_user);
  IF target_email IS NULL THEN RETURN jsonb_build_object('error','qa_account_ineligible'); END IF;
  IF p_confirm_email IS DISTINCT FROM target_email THEN RETURN jsonb_build_object('error','invalid_confirmation'); END IF;

  -- Delete only the admission record explicitly linked to this account and email.
  DELETE FROM private.admission_requests WHERE user_id=p_user AND email=lower(btrim(target_email));
  DELETE FROM auth.users WHERE id=p_user;
  INSERT INTO public.admin_audit_events(operator_user_id,action,outcome,target_type,target_id,request_id,client_ip,user_agent)
  VALUES (p_operator,'user.qa.removed','success','user_profile',p_user::text,p_request,p_ip,p_agent);
  RETURN jsonb_build_object('removed',true);
EXCEPTION WHEN foreign_key_violation OR raise_exception THEN
  RETURN jsonb_build_object('error','qa_account_protected');
END;
$$;

REVOKE ALL ON FUNCTION private.admin_learner_configuration_owner_v1(uuid,boolean),
  private.admin_learner_config_item_v1(text), private.admin_qa_removal_target_v1(uuid)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

REVOKE ALL ON FUNCTION public.admin_read_learner_config_v1(uuid,uuid,inet,text),
  public.admin_save_learner_config_v1(uuid,uuid,inet,text,text,text,jsonb),
  public.admin_qa_removal_available_v1(uuid,uuid), public.admin_remove_qa_account_v1(uuid,uuid,inet,text,uuid,text)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.admin_read_learner_config_v1(uuid,uuid,inet,text),
  public.admin_save_learner_config_v1(uuid,uuid,inet,text,text,text,jsonb),
  public.admin_qa_removal_available_v1(uuid,uuid), public.admin_remove_qa_account_v1(uuid,uuid,inet,text,uuid,text)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
