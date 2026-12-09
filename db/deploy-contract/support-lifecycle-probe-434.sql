DO $$
DECLARE
  definition text;
  default_value text;
  relation text;
  rpc text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO definition
  FROM pg_constraint WHERE conrelid='public.support_requests'::regclass
    AND conname='support_requests_status_check';
  IF definition IS NULL OR position('waiting_for_reply' IN definition)=0
     OR position('parked' IN definition)=0 THEN
    RAISE EXCEPTION 'Support lifecycle statuses are incomplete';
  END IF;

  SELECT pg_get_expr(adbin,adrelid) INTO default_value
  FROM pg_attrdef WHERE adrelid='public.support_requests'::regclass
    AND adnum=(SELECT attnum FROM pg_attribute WHERE attrelid='public.support_requests'::regclass AND attname='expires_at');
  IF default_value IS NULL OR position('365 days' IN default_value)=0 THEN
    RAISE EXCEPTION 'Support request retention default is not one year';
  END IF;

  FOREACH relation IN ARRAY ARRAY['public.support_request_candidates','public.support_request_events'] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=relation::regclass) THEN
      RAISE EXCEPTION 'Support lifecycle RLS disabled';
    END IF;
    IF has_table_privilege('anon',relation,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       OR has_table_privilege('authenticated',relation,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       OR NOT has_table_privilege('service_role',relation,'SELECT,INSERT')
       OR has_table_privilege('service_role',relation,'UPDATE,DELETE') THEN
      RAISE EXCEPTION 'Unexpected Support lifecycle table privileges';
    END IF;
  END LOOP;

  FOREACH rpc IN ARRAY ARRAY[
    'public.update_support_request_v2(uuid,jsonb,text,text,uuid,uuid,inet,text)',
    'public.append_support_request_event_v1(uuid,text,jsonb,text,text,uuid,uuid,inet,text)'
  ] LOOP
    IF has_function_privilege('anon',rpc,'EXECUTE')
       OR has_function_privilege('authenticated',rpc,'EXECUTE')
       OR NOT has_function_privilege('service_role',rpc,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected Support lifecycle RPC privileges';
    END IF;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.support_requests'::regclass AND attname='archived_at' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.support_requests'::regclass AND attname='waiting_for_actor' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.support_requests'::regclass AND attname='waiting_for_question' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Support lifecycle columns are missing';
  END IF;
END;
$$;
