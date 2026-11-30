DO $$
DECLARE routine text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM private.new_learner_defaults WHERE singleton AND admin_revision>=0)
    OR NOT EXISTS (SELECT 1 FROM private.learner_feature_flags WHERE key='training_question_reminder' AND admin_revision>=0)
    OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
      AND table_name='admin_audit_events' AND column_name='change_details' AND data_type='jsonb') THEN
    RAISE EXCEPTION 'admin_learner_configuration_schema_mismatch';
  END IF;
  FOREACH routine IN ARRAY ARRAY[
    'public.admin_read_learner_config_v1(uuid,uuid,inet,text)',
    'public.admin_save_learner_config_v1(uuid,uuid,inet,text,text,text,jsonb)',
    'public.admin_qa_removal_available_v1(uuid,uuid)',
    'public.admin_remove_qa_account_v1(uuid,uuid,inet,text,uuid,text)'
  ] LOOP
    IF NOT has_function_privilege('service_role', routine, 'EXECUTE')
      OR has_function_privilege('anon', routine, 'EXECUTE')
      OR has_function_privilege('authenticated', routine, 'EXECUTE') THEN
      RAISE EXCEPTION 'admin_learner_configuration_privilege_mismatch: %', routine;
    END IF;
  END LOOP;
END
$$;
