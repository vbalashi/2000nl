DO $$
DECLARE
  table_name regclass;
  signature text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM private.learner_feature_flags WHERE key = 'product_analytics') THEN
    RAISE EXCEPTION 'Product Analytics audience is missing';
  END IF;

  FOREACH table_name IN ARRAY ARRAY[
    'private.learner_feature_excluded_groups'::regclass,
    'private.learner_feature_excluded_users'::regclass,
    'private.learner_group_registration_receipts'::regclass,
    'private.product_analytics_runtime'::regclass,
    'private.product_analytics_first_saved'::regclass,
    'private.product_analytics_outbox'::regclass
  ] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = table_name)
       OR has_table_privilege('anon', table_name, 'SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege('authenticated', table_name, 'SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege('service_role', table_name, 'SELECT,INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'Group or analytics table exposed: %', table_name;
    END IF;
  END LOOP;

  FOREACH signature IN ARRAY ARRAY[
    'public.admin_read_learner_groups_v1(uuid)',
    'public.admin_save_learner_group_v1(uuid,uuid,uuid,text,jsonb)',
    'public.claim_product_analytics_events_v1(text,uuid[])',
    'public.prepare_product_analytics_delivery_v1(uuid)',
    'public.settle_product_analytics_events_v1(uuid,uuid[],uuid[],integer)'
  ] LOOP
    IF has_function_privilege('anon', signature, 'EXECUTE')
       OR has_function_privilege('authenticated', signature, 'EXECUTE')
       OR NOT has_function_privilege('service_role', signature, 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected group or analytics RPC permission: %', signature;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM public.dictionary_access_groups
    WHERE key = 'testers' AND (assign_on_registration OR assign_on_invitation)
  ) THEN
    RAISE EXCEPTION 'Tester membership must be assigned manually';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'auth.users'::regclass AND tgname = 'trg_access_group_assignment' AND tgenabled = 'O'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'auth.users'::regclass AND tgname = 'trg_product_analytics_signup' AND tgenabled = 'O'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'public.word_entries'::regclass AND tgname = 'trg_product_analytics_first_saved' AND tgenabled = 'O'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'private.admission_requests'::regclass
      AND tgname = 'trg_product_analytics_admission_exclusion' AND tgenabled = 'O'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'public.training_sessions'::regclass AND tgname = 'trg_product_analytics_training' AND tgenabled = 'O'
  ) THEN
    RAISE EXCEPTION 'Group provisioning or analytics trigger is missing';
  END IF;
END;
$$;
