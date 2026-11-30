DO $$
DECLARE routine text := 'public.admin_assistant_allowances_v1(uuid,uuid,uuid,boolean)';
BEGIN
  IF has_function_privilege('anon',routine,'EXECUTE')
     OR has_function_privilege('authenticated',routine,'EXECUTE')
     OR NOT has_function_privilege('service_role',routine,'EXECUTE')
     OR position('premiumSources' IN pg_get_functiondef(routine::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'Admin Premium source projection missing or misconfigured';
  END IF;
END;
$$;
