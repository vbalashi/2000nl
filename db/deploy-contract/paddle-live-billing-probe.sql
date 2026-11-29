-- Read-only structural and privilege gate; never reads customer payment data.
DO $$
DECLARE table_name text; routine text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['private.paddle_live_attempts','private.paddle_live_events','private.paddle_live_checkout_reservations'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid=to_regclass(table_name) AND relrowsecurity)
      OR has_table_privilege('anon',table_name,'SELECT') OR has_table_privilege('authenticated',table_name,'SELECT')
      OR has_table_privilege('service_role',table_name,'SELECT') THEN
      RAISE EXCEPTION 'live billing table or access invalid: %',table_name;
    END IF;
  END LOOP;
  FOREACH routine IN ARRAY ARRAY['public.register_paddle_live_attempt(text,uuid,text,text)',
    'public.record_paddle_live_event(jsonb)','public.claim_paddle_live_checkout(uuid,uuid,text,text)',
    'public.bind_paddle_live_checkout(uuid,uuid,text)','public.read_paddle_live_checkout_reservation(uuid)',
    'public.release_canceled_paddle_live_checkout(uuid,text)'] LOOP
    IF to_regprocedure(routine) IS NULL OR has_function_privilege('anon',routine,'EXECUTE')
      OR has_function_privilege('authenticated',routine,'EXECUTE') OR NOT has_function_privilege('service_role',routine,'EXECUTE') THEN
      RAISE EXCEPTION 'live billing routine or access invalid: %',routine;
    END IF;
  END LOOP;
  IF has_function_privilege('anon','public.read_paddle_live_access()','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.read_paddle_live_access()','EXECUTE')
    OR position('paddle_live_access_v1' IN pg_get_functiondef('private.effective_learning_tier_v1(uuid,timestamp with time zone)'::regprocedure))=0
    OR position('paddle_live_access_v1' IN pg_get_functiondef('private.read_assistant_allowances_v1(uuid,boolean,timestamp with time zone)'::regprocedure))=0 THEN
    RAISE EXCEPTION 'live entitlement integration or access invalid';
  END IF;
END $$;
