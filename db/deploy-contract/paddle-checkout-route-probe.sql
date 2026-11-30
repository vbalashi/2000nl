DO $$
BEGIN
  IF public.read_paddle_checkout_route_v1() IS NULL
     OR public.read_paddle_checkout_route_v1() NOT IN ('app', 'website') THEN
    RAISE EXCEPTION 'Invalid Paddle checkout route configuration';
  END IF;
  IF has_function_privilege('anon','public.read_paddle_checkout_route_v1()','EXECUTE')
     OR has_function_privilege('authenticated','public.admin_paddle_checkout_route_v1(uuid,uuid,inet,text,text,text)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.admin_paddle_checkout_route_v1(uuid,uuid,inet,text,text,text)','EXECUTE')
     OR has_table_privilege('service_role','private.paddle_checkout_routing','UPDATE')
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='private.paddle_checkout_routing'::regclass) THEN
    RAISE EXCEPTION 'Invalid Paddle checkout route privileges';
  END IF;
END;
$$;
