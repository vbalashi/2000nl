DO $probe$
DECLARE target regprocedure;
BEGIN
 FOREACH target IN ARRAY ARRAY[
   'public.complete_initial_language_setup_v1(text,boolean,text,boolean)'::regprocedure,
   'public.restart_language_setup_v1(integer,jsonb,text,text,text)'::regprocedure
 ] LOOP
   IF has_function_privilege('anon',target,'EXECUTE')
     OR has_function_privilege('service_role',target,'EXECUTE')
     OR NOT has_function_privilege('authenticated',target,'EXECUTE')
     OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=target AND prosecdef
        AND proconfig @> ARRAY['search_path=pg_catalog']) THEN
     RAISE EXCEPTION 'Invalid onboarding language RPC privileges';
   END IF;
 END LOOP;
END
$probe$;
