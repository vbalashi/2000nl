BEGIN;

ALTER TABLE public.dictionary_access_groups
  ADD COLUMN assign_on_registration boolean NOT NULL DEFAULT false,
  ADD COLUMN assign_on_invitation boolean NOT NULL DEFAULT false,
  ADD COLUMN grants_premium boolean NOT NULL DEFAULT false,
  ADD COLUMN admin_revision bigint NOT NULL DEFAULT 0,
  ADD CONSTRAINT dictionary_access_groups_testers_manual CHECK (
    key <> 'testers' OR (NOT assign_on_registration AND NOT assign_on_invitation)
  );

ALTER TABLE public.dictionary_access_group_members
  ADD COLUMN assignment_source text NOT NULL DEFAULT 'manual'
    CHECK (assignment_source IN ('manual', 'registration', 'invitation'));

ALTER TABLE private.admission_requests ADD COLUMN has_pending_group_invitation boolean NOT NULL DEFAULT false;

CREATE TABLE private.learner_group_registration_receipts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
ALTER TABLE private.learner_group_registration_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.learner_group_registration_receipts
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

CREATE TABLE private.learner_feature_excluded_groups (
  feature_key text REFERENCES private.learner_feature_flags(key) ON DELETE CASCADE,
  group_id uuid REFERENCES public.dictionary_access_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (feature_key, group_id)
);
CREATE TABLE private.learner_feature_excluded_users (
  feature_key text REFERENCES private.learner_feature_flags(key) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (feature_key, user_id)
);
CREATE INDEX learner_feature_excluded_groups_group_idx ON private.learner_feature_excluded_groups(group_id);
CREATE INDEX learner_feature_excluded_users_user_idx ON private.learner_feature_excluded_users(user_id);
ALTER TABLE private.learner_feature_excluded_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.learner_feature_excluded_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.learner_feature_excluded_groups, private.learner_feature_excluded_users
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

INSERT INTO private.learner_feature_flags(key, mode) VALUES ('product_analytics', 'all');

CREATE OR REPLACE FUNCTION private.learner_feature_enabled_v1(p_feature text, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT COALESCE((
    SELECT
      (mode = 'all' OR (mode = 'targeted' AND (
        EXISTS (SELECT 1 FROM private.learner_feature_users u WHERE u.feature_key = p_feature AND u.user_id = p_user)
        OR EXISTS (
          SELECT 1 FROM private.learner_feature_groups g
          JOIN public.dictionary_access_group_members m ON m.group_id = g.group_id
          WHERE g.feature_key = p_feature AND m.user_id = p_user
        )
      )))
      AND NOT EXISTS (
        SELECT 1 FROM private.learner_feature_excluded_users u WHERE u.feature_key = p_feature AND u.user_id = p_user
      )
      AND NOT EXISTS (
        SELECT 1 FROM private.learner_feature_excluded_groups g
        JOIN public.dictionary_access_group_members m ON m.group_id = g.group_id
        WHERE g.feature_key = p_feature AND m.user_id = p_user
      )
    FROM private.learner_feature_flags WHERE key = p_feature AND p_user IS NOT NULL
  ), false);
$$;

CREATE FUNCTION private.learner_group_premium_v1(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.dictionary_access_group_members m
    JOIN public.dictionary_access_groups g ON g.id = m.group_id
    WHERE m.user_id = p_user AND g.grants_premium
  );
$$;

CREATE FUNCTION private.apply_learner_group_assignments_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE invited boolean;
BEGIN
  IF NEW.email IS NULL OR NEW.email_confirmed_at IS NULL OR NEW.is_anonymous
    OR EXISTS (SELECT 1 FROM public.admin_operators op
      WHERE op.user_id = NEW.id OR op.email = lower(btrim(NEW.email)))
  THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.email_confirmed_at IS NOT NULL THEN RETURN NEW; END IF;

  -- A later confirmation cannot restore group memberships removed by an operator.
  INSERT INTO private.learner_group_registration_receipts(user_id)
  VALUES (NEW.id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN NEW; END IF;

  -- Only a previously recorded, still-approved operator invitation can add its groups.
  UPDATE private.admission_requests
  SET has_pending_group_invitation = false
  WHERE email = lower(btrim(NEW.email)) AND status = 'approved'
    AND has_pending_group_invitation;
  invited := FOUND;

  INSERT INTO public.dictionary_access_group_members(group_id, user_id, assignment_source)
  SELECT g.id, NEW.id, CASE WHEN invited AND g.assign_on_invitation THEN 'invitation' ELSE 'registration' END
  FROM public.dictionary_access_groups g
  WHERE g.key <> 'testers' AND (g.assign_on_registration OR (invited AND g.assign_on_invitation))
  ORDER BY g.id
  ON CONFLICT (group_id, user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_access_group_assignment
AFTER INSERT OR UPDATE OF email_confirmed_at ON auth.users
FOR EACH ROW EXECUTE FUNCTION private.apply_learner_group_assignments_v1();

CREATE OR REPLACE FUNCTION public.admin_admission_mutate(p_operator uuid, p_action text, p_emails text[], p_mode text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE c private.admission_control; e text; old_status text; was_invited boolean; new_status text; result jsonb='[]';
BEGIN
 PERFORM private.admission_operator(p_operator);
 IF p_request_id IS NULL OR p_action IS NULL OR p_action NOT IN ('approve','reject','revoke','invite','mode') THEN RAISE EXCEPTION 'invalid_admission_action'; END IF;
 SELECT * INTO STRICT c FROM private.admission_control WHERE singleton FOR UPDATE;
 IF p_action='mode' THEN
  IF p_mode IS NULL OR p_mode NOT IN ('invite-only','approval-required','open') THEN RAISE EXCEPTION 'invalid_admission_mode'; END IF;
  IF c.mode<>p_mode THEN
   UPDATE private.admission_control SET mode=p_mode,updated_at=now() WHERE singleton;
   INSERT INTO public.admin_audit_events(operator_user_id,action,outcome,target_type,target_id,request_id)
   VALUES(p_operator,'admission.mode','success','admission_mode',p_mode,p_request_id);
  END IF;
  RETURN jsonb_build_object('mode',p_mode);
 END IF;
 IF cardinality(p_emails) IS NULL OR cardinality(p_emails)<1 OR cardinality(p_emails)>100 THEN RAISE EXCEPTION 'invalid_admission_batch'; END IF;
 -- Validate the complete batch before changing any row, deterministic order for concurrent operators.
 IF EXISTS(SELECT 1 FROM unnest(p_emails) x WHERE x IS NULL OR length(btrim(x))>320 OR btrim(x)!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') THEN RAISE EXCEPTION 'invalid_admission_email'; END IF;
 FOR e IN SELECT DISTINCT lower(btrim(x)) FROM unnest(p_emails) x ORDER BY 1 LOOP
  SELECT status,has_pending_group_invitation INTO old_status,was_invited FROM private.admission_requests WHERE email=e FOR UPDATE;
  IF old_status IS NULL AND p_action<>'invite' THEN
   result=result||jsonb_build_array(jsonb_build_object('email',e,'outcome','not_found'));CONTINUE;
  END IF;
  IF p_action='reject' AND old_status IN ('approved','revoked') THEN
   result=result||jsonb_build_array(jsonb_build_object('email',e,'outcome','unchanged'));CONTINUE;
  END IF;
  new_status=CASE p_action WHEN 'approve' THEN 'approved' WHEN 'invite' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'revoked' END;
  IF new_status IS NOT DISTINCT FROM old_status AND (p_action<>'invite' OR was_invited) THEN
   result=result||jsonb_build_array(jsonb_build_object('email',e,'outcome','unchanged'));CONTINUE;
  END IF;
  INSERT INTO private.admission_requests(email,status,decided_by,has_pending_group_invitation)
  VALUES(e,new_status,p_operator,p_action='invite')
  ON CONFLICT(email) DO UPDATE SET status=EXCLUDED.status,decided_by=EXCLUDED.decided_by,
    has_pending_group_invitation=EXCLUDED.has_pending_group_invitation,updated_at=now();
  INSERT INTO public.admin_audit_events(operator_user_id,action,outcome,target_type,target_id,request_id)
  VALUES(p_operator,'admission.'||p_action,'success','admission_email',CASE WHEN length(e)<=160 THEN e ELSE encode(sha256(convert_to(e,'UTF8')),'hex') END,p_request_id);
  result=result||jsonb_build_array(jsonb_build_object('email',e,'outcome','changed','status',new_status));
 END LOOP;
 RETURN jsonb_build_object('results',result);
END;
$_$;

CREATE OR REPLACE FUNCTION private.effective_learning_tier_v1(p_user uuid,p_at timestamptz)
RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN legacy.tier IN ('premium','admin') THEN legacy.tier
    WHEN private.manual_premium_until_v1(p_user,p_at) IS NOT NULL THEN 'premium'
    WHEN private.learner_group_premium_v1(p_user) THEN 'premium'
    WHEN (private.paddle_live_access_v1(p_user)->>'active')::boolean THEN 'premium'
    ELSE coalesce(legacy.tier,'free')
  END
  FROM (SELECT (SELECT subscription_tier FROM public.user_settings WHERE user_id=p_user) AS tier) legacy;
$$;

CREATE OR REPLACE FUNCTION private.read_assistant_allowances_v1(p_user uuid,p_allow_sandbox boolean,p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  WITH availability AS (
    SELECT coalesce(a.ai_replies,d.ai_replies) AS ai_replies,
      coalesce(a.dictations,d.dictations) AS dictations,
      greatest(0,100-coalesce(m.meaning_count,0)) AS remaining_meanings,
      private.manual_premium_until_v1(p_user,p_at) AS manual_until,
      coalesce(s.subscription_tier IN ('premium','admin'),false) AS legacy_premium
    FROM private.assistant_allowance_defaults d
    LEFT JOIN private.assistant_allowance_accounts a ON a.user_id=p_user
    LEFT JOIN private.personal_meaning_usage m ON m.user_id=p_user
    LEFT JOIN public.user_settings s ON s.user_id=p_user
    WHERE d.singleton
  ), expired AS (
    SELECT count(*) FILTER (WHERE feature='ai_reply') AS ai_replies,
      count(*) FILTER (WHERE feature='dictation') AS dictations
    FROM private.assistant_allowance_operations
    WHERE user_id=p_user AND state='reserved' AND expires_at<=p_at AND charged
  )
  SELECT jsonb_build_object(
    'premium', legacy_premium OR manual_until IS NOT NULL OR private.learner_group_premium_v1(p_user) OR
      (private.paddle_live_access_v1(p_user)->>'active')::boolean OR
      CASE WHEN p_allow_sandbox IS TRUE THEN (private.paddle_sandbox_access_v1(p_user)->>'active')::boolean ELSE false END,
    'manualUntil',manual_until,
    'aiRepliesRemaining',availability.ai_replies+expired.ai_replies,
    'dictationsRemaining',availability.dictations+expired.dictations,
    'personalMeaningsRemaining',remaining_meanings
  )
  FROM availability CROSS JOIN expired;
$$;

CREATE OR REPLACE FUNCTION private.admin_learner_config_item_v1(p_key text)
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
    ) || CASE WHEN flag.key='product_analytics' THEN jsonb_build_object(
      'excludedGroupIds', COALESCE((SELECT jsonb_agg(group_id ORDER BY group_id)
        FROM private.learner_feature_excluded_groups WHERE feature_key=flag.key), '[]'),
      'excludedUserIds', COALESCE((SELECT jsonb_agg(user_id ORDER BY user_id)
        FROM private.learner_feature_excluded_users WHERE feature_key=flag.key), '[]')
    ) ELSE '{}'::jsonb END
    FROM private.learner_feature_flags flag WHERE p_key=flag.key AND p_key<>'registration'
  )
  SELECT jsonb_build_object('value', value, 'revision', md5(admin_revision::text || ':' || value::text))
  FROM item;
$$;

CREATE OR REPLACE FUNCTION public.admin_read_learner_config_v1(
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
      || jsonb_build_object('key', key, 'editable', key IN ('training_question_reminder', 'product_analytics')) ORDER BY key)
      FROM private.learner_feature_flags), '[]'),
    'groups', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name,id)
      FROM public.dictionary_access_groups), '[]')
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_learner_config_v1(
  p_operator uuid, p_request uuid, p_ip inet, p_agent text,
  p_key text, p_revision text, p_value jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  before_item jsonb;
  after_item jsonb;
  preferences jsonb;
  groups uuid[];
  users uuid[];
  excluded_groups uuid[];
  excluded_users uuid[];
  group_targets uuid[];
  user_targets uuid[];
  audit_action text;
BEGIN
  IF NOT private.admin_learner_configuration_owner_v1(p_operator) THEN
    RETURN jsonb_build_object('error','forbidden');
  END IF;
  IF p_key='registration' THEN
    SELECT material_preferences INTO preferences FROM private.new_learner_defaults WHERE singleton FOR UPDATE;
    audit_action := 'learner.defaults.updated';
  ELSIF p_key IN ('training_question_reminder', 'product_analytics') THEN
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
    IF p_key='product_analytics' THEN
      IF NOT (p_value ? 'excludedGroupIds') THEN
        p_value := p_value || jsonb_build_object('excludedGroupIds', before_item->'value'->'excludedGroupIds');
      END IF;
      IF NOT (p_value ? 'excludedUserIds') THEN
        p_value := p_value || jsonb_build_object('excludedUserIds', before_item->'value'->'excludedUserIds');
      END IF;
    ELSE
      p_value := p_value || '{"excludedGroupIds":[],"excludedUserIds":[]}'::jsonb;
    END IF;
    IF COALESCE(p_value->>'mode','') NOT IN ('off','targeted','all')
      OR EXISTS (
        SELECT 1 FROM unnest(ARRAY['groupIds','userIds','excludedGroupIds','excludedUserIds']) AS fields(field)
        WHERE jsonb_typeof(p_value->field) IS DISTINCT FROM 'array'
      ) THEN
      RETURN jsonb_build_object('error','invalid_request');
    END IF;
    IF EXISTS (
      SELECT 1 FROM unnest(ARRAY['groupIds','userIds','excludedGroupIds','excludedUserIds']) AS fields(field)
      WHERE jsonb_array_length(p_value->field)>1000
    ) THEN RETURN jsonb_build_object('error','invalid_request'); END IF;
    SELECT ARRAY(SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(p_value->'groupIds')) INTO groups;
    SELECT ARRAY(SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(p_value->'userIds')) INTO users;
    SELECT ARRAY(SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(p_value->'excludedGroupIds')) INTO excluded_groups;
    SELECT ARRAY(SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(p_value->'excludedUserIds')) INTO excluded_users;
    IF cardinality(groups) <> jsonb_array_length(p_value->'groupIds')
      OR cardinality(users) <> jsonb_array_length(p_value->'userIds')
      OR cardinality(excluded_groups) <> jsonb_array_length(p_value->'excludedGroupIds')
      OR cardinality(excluded_users) <> jsonb_array_length(p_value->'excludedUserIds')
      OR array_position(groups||users||excluded_groups||excluded_users,NULL) IS NOT NULL
      OR (p_value->>'mode'='targeted' AND cardinality(groups)+cardinality(users)=0) THEN
      RETURN jsonb_build_object('error','invalid_request');
    END IF;
    SELECT ARRAY(SELECT DISTINCT id FROM unnest(groups||excluded_groups) ids(id)) INTO group_targets;
    SELECT ARRAY(SELECT DISTINCT id FROM unnest(users||excluded_users) ids(id)) INTO user_targets;
    PERFORM 1 FROM public.dictionary_access_groups WHERE id=ANY(group_targets) ORDER BY id FOR KEY SHARE;
    IF (SELECT count(*) FROM public.dictionary_access_groups WHERE id=ANY(group_targets)) <> cardinality(group_targets) THEN
      RETURN jsonb_build_object('error','audience_unavailable');
    END IF;
    PERFORM 1 FROM auth.users u WHERE u.id=ANY(user_targets) AND u.deleted_at IS NULL
      AND (p_key='product_analytics' OR NOT EXISTS (
        SELECT 1 FROM public.admin_operators op WHERE op.user_id=u.id OR op.email=lower(btrim(u.email))
      ))
      ORDER BY u.id FOR KEY SHARE;
    IF (SELECT count(*) FROM auth.users u WHERE u.id=ANY(user_targets) AND u.deleted_at IS NULL
        AND (p_key='product_analytics' OR NOT EXISTS (
          SELECT 1 FROM public.admin_operators op WHERE op.user_id=u.id OR op.email=lower(btrim(u.email))
        ))) <> cardinality(user_targets) THEN
      RETURN jsonb_build_object('error','audience_unavailable');
    END IF;
    DELETE FROM private.learner_feature_groups WHERE feature_key=p_key AND group_id<>ALL(groups);
    DELETE FROM private.learner_feature_users WHERE feature_key=p_key AND user_id<>ALL(users);
    DELETE FROM private.learner_feature_excluded_groups WHERE feature_key=p_key AND group_id<>ALL(excluded_groups);
    DELETE FROM private.learner_feature_excluded_users WHERE feature_key=p_key AND user_id<>ALL(excluded_users);
    INSERT INTO private.learner_feature_groups(feature_key,group_id)
      SELECT p_key,id FROM unnest(groups) ids(id) ON CONFLICT DO NOTHING;
    INSERT INTO private.learner_feature_users(feature_key,user_id)
      SELECT p_key,id FROM unnest(users) ids(id) ON CONFLICT DO NOTHING;
    INSERT INTO private.learner_feature_excluded_groups(feature_key,group_id)
      SELECT p_key,id FROM unnest(excluded_groups) ids(id) ON CONFLICT DO NOTHING;
    INSERT INTO private.learner_feature_excluded_users(feature_key,user_id)
      SELECT p_key,id FROM unnest(excluded_users) ids(id) ON CONFLICT DO NOTHING;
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
    'learner.configuration.read','learner.defaults.updated','learner.feature.updated','user.qa.removed',
    'support.request.updated','learner.group.created','learner.group.updated'
  ]::text[])
);

CREATE FUNCTION private.learner_group_admin_item_v1(p_group uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT item.value || jsonb_build_object(
    'memberCount', (SELECT count(*) FROM public.dictionary_access_group_members m WHERE m.group_id=g.id),
    'revision', md5(g.admin_revision::text || ':' || item.value::text)
  )
  FROM public.dictionary_access_groups g
  CROSS JOIN LATERAL (
    SELECT jsonb_build_object(
      'id',g.id,'key',g.key,'name',g.name,'description',nullif(btrim(g.description),''),
      'assignOnRegistration',g.assign_on_registration,'assignOnInvitation',g.assign_on_invitation,
      'grantsPremium',g.grants_premium
    ) AS value
  ) item
  WHERE g.id=p_group;
$$;

CREATE FUNCTION public.admin_read_learner_groups_v1(p_operator uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT private.admin_learner_configuration_owner_v1(p_operator) THEN
    RETURN jsonb_build_object('error','forbidden');
  END IF;
  RETURN jsonb_build_object(
    'groups', COALESCE((
      SELECT jsonb_agg(private.learner_group_admin_item_v1(id) ORDER BY name,id)
      FROM public.dictionary_access_groups
    ),'[]')
  );
END;
$$;

CREATE FUNCTION public.admin_save_learner_group_v1(
  p_operator uuid, p_request uuid, p_group uuid, p_revision text, p_value jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  before_item jsonb;
  after_item jsonb;
  saved_group uuid;
  group_key text := lower(btrim(p_value->>'key'));
  group_name text := btrim(p_value->>'name');
  group_description text := nullif(btrim(p_value->>'description'),'');
  apply_on_registration boolean;
  apply_on_invitation boolean;
  grant_premium boolean;
BEGIN
  IF NOT private.admin_learner_configuration_owner_v1(p_operator) THEN
    RETURN jsonb_build_object('error','forbidden');
  END IF;
  IF p_request IS NULL OR (p_group IS NULL) <> (p_revision IS NULL)
    OR jsonb_typeof(p_value) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_value->'key') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_value->'name') IS DISTINCT FROM 'string'
    OR coalesce(jsonb_typeof(p_value->'description'),'null') NOT IN ('null','string')
    OR length(coalesce(group_description,''))>500
    OR length(group_name) NOT BETWEEN 1 AND 120
    OR EXISTS (
      SELECT 1 FROM unnest(ARRAY['assignOnRegistration','assignOnInvitation','grantsPremium']) AS fields(field)
      WHERE jsonb_typeof(p_value->field) IS DISTINCT FROM 'boolean'
    ) THEN RETURN jsonb_build_object('error','invalid_request'); END IF;

  apply_on_registration := (p_value->>'assignOnRegistration')::boolean;
  apply_on_invitation := (p_value->>'assignOnInvitation')::boolean;
  grant_premium := (p_value->>'grantsPremium')::boolean;
  IF group_key='testers' AND (apply_on_registration OR apply_on_invitation) THEN
    RETURN jsonb_build_object('error','invalid_request');
  END IF;

  IF p_group IS NULL THEN
    IF group_key !~ '^[a-z][a-z0-9_-]{0,62}$' THEN RETURN jsonb_build_object('error','invalid_request'); END IF;
    INSERT INTO public.dictionary_access_groups(key,name,description,assign_on_registration,assign_on_invitation,grants_premium)
    VALUES(group_key,group_name,group_description,apply_on_registration,apply_on_invitation,grant_premium)
    ON CONFLICT (key) DO NOTHING RETURNING id INTO saved_group;
    IF NOT FOUND THEN RETURN jsonb_build_object('error','group_key_conflict'); END IF;
  ELSE
    PERFORM 1 FROM public.dictionary_access_groups WHERE id=p_group FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('error','not_found'); END IF;
    before_item := private.learner_group_admin_item_v1(p_group);
    IF p_revision IS DISTINCT FROM before_item->>'revision' THEN
      RETURN jsonb_build_object('error','stale_revision');
    END IF;
    IF group_key IS DISTINCT FROM before_item->>'key' THEN RETURN jsonb_build_object('error','invalid_request'); END IF;
    UPDATE public.dictionary_access_groups SET name=group_name,description=group_description,
      assign_on_registration=apply_on_registration,assign_on_invitation=apply_on_invitation,
      grants_premium=grant_premium,admin_revision=admin_revision+1,updated_at=now()
    WHERE id=p_group RETURNING id INTO saved_group;
  END IF;

  after_item := private.learner_group_admin_item_v1(saved_group);
  INSERT INTO public.admin_audit_events(operator_user_id,action,outcome,target_type,target_id,request_id,change_details)
  VALUES (p_operator,CASE WHEN p_group IS NULL THEN 'learner.group.created' ELSE 'learner.group.updated' END,
    'success','dictionary_access_group',saved_group::text,p_request,
    jsonb_build_object('before',before_item,'after',after_item));
  RETURN jsonb_build_object('group',after_item);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_owner_user_access_v1(
  p_operator uuid, p_user uuid, p_request uuid, p_group_id text, p_member boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  selected_group uuid;
  tester_result jsonb;
BEGIN
  PERFORM 1 FROM public.admin_operators
   WHERE user_id=p_operator AND is_active AND 'owner'=ANY(permissions) FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','forbidden'); END IF;

  IF (p_member IS NULL) <> (p_group_id IS NULL) THEN
    RETURN jsonb_build_object('error','invalid_request');
  END IF;
  IF p_member IS NULL THEN
    PERFORM 1 FROM auth.users WHERE id=p_user FOR KEY SHARE;
    IF NOT FOUND THEN RETURN jsonb_build_object('error','not_found'); END IF;
    INSERT INTO public.admin_audit_events(operator_user_id,action,outcome,target_type,target_id,request_id)
    VALUES(p_operator,'user.access.read','success','user_profile',p_user::text,p_request);
  ELSIF p_group_id='testers' THEN
    tester_result := public.admin_user_tester_access(p_operator, p_user, p_request, p_member);
    IF tester_result ? 'error' THEN RETURN tester_result; END IF;
  ELSE
    IF p_group_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN jsonb_build_object('error','invalid_request');
    END IF;
    PERFORM 1 FROM auth.users WHERE id=p_user FOR NO KEY UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('error','not_found'); END IF;
    SELECT id INTO selected_group FROM public.dictionary_access_groups
    WHERE id=p_group_id::uuid AND key <> 'testers' FOR SHARE;
    IF NOT FOUND THEN RETURN jsonb_build_object('error','group_unavailable'); END IF;
    IF p_member THEN
      INSERT INTO public.dictionary_access_group_members(group_id,user_id)
      VALUES(selected_group,p_user) ON CONFLICT DO NOTHING;
    ELSE
      DELETE FROM public.dictionary_access_group_members WHERE group_id=selected_group AND user_id=p_user;
    END IF;
    IF FOUND THEN
      INSERT INTO public.admin_audit_events(operator_user_id,action,outcome,target_type,target_id,request_id)
      VALUES(p_operator,CASE WHEN p_member THEN 'user.group.added' ELSE 'user.group.removed' END,
        'success','user_group_membership',p_user::text || '/' || selected_group::text,p_request);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'groups', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',CASE WHEN g.key='testers' THEN 'testers' ELSE g.id::text END,
      'name',g.name,'description',nullif(btrim(g.description),''),
      'member',m.user_id IS NOT NULL,
      'source',m.assignment_source,
      'grantsPremium',g.grants_premium,
      'dictionaries',COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id',d.id,'name',d.name) ORDER BY d.name,d.id)
        FROM public.dictionaries d
        WHERE d.publication_state<>'unpublished' AND EXISTS (
          SELECT 1 FROM public.dictionary_entitlements e
          WHERE e.dictionary_id=d.id AND e.subject_type='group' AND e.subject_key=g.key
            AND (e.starts_at IS NULL OR e.starts_at<=now()) AND (e.ends_at IS NULL OR e.ends_at>now())
        )
      ),'[]'),
      'productAnalytics',CASE
        WHEN EXISTS (SELECT 1 FROM private.learner_feature_excluded_groups f
          WHERE f.feature_key='product_analytics' AND f.group_id=g.id) THEN 'excluded'
        WHEN EXISTS (SELECT 1 FROM private.learner_feature_groups f
          WHERE f.feature_key='product_analytics' AND f.group_id=g.id) THEN 'included'
        ELSE 'inherited'
      END
    ) ORDER BY g.name,g.id),'[]'::jsonb)
      FROM public.dictionary_access_groups g LEFT JOIN public.dictionary_access_group_members m
      ON m.group_id=g.id AND m.user_id=p_user),
    'operatorActive', EXISTS(SELECT 1 FROM public.admin_operators WHERE user_id=p_user AND is_active)
  );
END;
$$;
CREATE OR REPLACE FUNCTION public.replace_dictionary_access_group(p_key text, p_name text, p_member_ids uuid[] DEFAULT ARRAY[]::uuid[]) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_key text := lower(btrim(COALESCE(p_key, '')));
  v_name text := btrim(COALESCE(p_name, ''));
  v_group_id uuid;
  v_members uuid[] := ARRAY(
    SELECT DISTINCT user_id
    FROM unnest(COALESCE(p_member_ids, ARRAY[]::uuid[])) AS requested(user_id)
    ORDER BY user_id
  );
BEGIN
  IF v_key = '' OR length(v_key) > 64 OR v_name = '' OR length(v_name) > 120 THEN
    RAISE EXCEPTION 'invalid_dictionary_access_group';
  END IF;
  INSERT INTO public.dictionary_access_groups(key, name, updated_at)
    VALUES (v_key, v_name, now())
    ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
    RETURNING id INTO v_group_id;

  DELETE FROM public.dictionary_access_group_members
  WHERE group_id = v_group_id AND user_id <> ALL(v_members);
  INSERT INTO public.dictionary_access_group_members(group_id, user_id)
    SELECT v_group_id, user_id FROM unnest(v_members) AS requested(user_id)
    ON CONFLICT (group_id, user_id) DO NOTHING;
  RETURN jsonb_build_object('id', v_group_id, 'key', v_key, 'name', v_name, 'memberIds', v_members);
END;
$$;

REVOKE ALL ON FUNCTION private.learner_group_premium_v1(uuid), private.apply_learner_group_assignments_v1(),
  private.learner_group_admin_item_v1(uuid)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
REVOKE ALL ON FUNCTION public.admin_read_learner_groups_v1(uuid),
  public.admin_save_learner_group_v1(uuid,uuid,uuid,text,jsonb)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.admin_read_learner_groups_v1(uuid),
  public.admin_save_learner_group_v1(uuid,uuid,uuid,text,jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
