DO $$
DECLARE routine text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM private.learner_feature_flags WHERE key = 'paddle_live_checkout')
    OR has_table_privilege('service_role', 'private.learner_feature_flags', 'UPDATE') THEN
    RAISE EXCEPTION 'live_checkout_flag_mismatch';
  END IF;
  FOREACH routine IN ARRAY ARRAY['public.read_paddle_live_checkout_enabled_v1(uuid)',
    'public.claim_enabled_paddle_live_checkout_v1(uuid,uuid,text,text)'] LOOP
    IF NOT has_function_privilege('service_role', routine, 'EXECUTE')
      OR has_function_privilege('anon', routine, 'EXECUTE')
      OR has_function_privilege('authenticated', routine, 'EXECUTE') THEN
      RAISE EXCEPTION 'live_checkout_switch_privilege_mismatch';
    END IF;
  END LOOP;
END
$$;
