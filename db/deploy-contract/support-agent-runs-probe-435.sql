DO $$
BEGIN
  IF to_regclass('public.support_request_runs') IS NULL THEN
    RAISE EXCEPTION 'DB435 support_request_runs is missing';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.support_request_runs'::regclass) THEN
    RAISE EXCEPTION 'DB435 support_request_runs must have RLS enabled';
  END IF;
  IF has_table_privilege('anon','public.support_request_runs','SELECT') OR
     has_table_privilege('authenticated','public.support_request_runs','SELECT') THEN
    RAISE EXCEPTION 'DB435 support_request_runs must not be directly readable by browser roles';
  END IF;
  IF has_function_privilege('anon','public.start_support_request_run_v1(uuid,uuid,text,uuid,uuid,inet,text)','EXECUTE') OR
     has_function_privilege('authenticated','public.start_support_request_run_v1(uuid,uuid,text,uuid,uuid,inet,text)','EXECUTE') THEN
    RAISE EXCEPTION 'DB435 run creation must remain behind the server authorization boundary';
  END IF;
  IF NOT has_function_privilege('service_role','public.start_support_request_run_v1(uuid,uuid,text,uuid,uuid,inet,text)','EXECUTE') OR
     NOT has_function_privilege('service_role','public.complete_support_request_run_v1(uuid,timestamptz,text,text,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'DB435 service run functions are unavailable';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.support_request_events'::regclass
      AND conname='support_request_events_kind_check'
      AND pg_get_constraintdef(oid) LIKE '%owner_message%agent_response%'
  ) THEN
    RAISE EXCEPTION 'DB435 owner and agent conversation milestones are missing';
  END IF;
END $$;
