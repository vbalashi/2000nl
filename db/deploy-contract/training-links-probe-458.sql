DO $$
DECLARE
  t regclass;
  f regprocedure := 'public.training_presentation(uuid,uuid,text,uuid)'::regprocedure;
  a regprocedure := 'public.perform_platform_v2_card_action_as_principal(uuid,text,uuid,text,text,uuid,text,text,uuid,jsonb,text,text,uuid,uuid)'::regprocedure;
BEGIN
  FOREACH t IN ARRAY ARRAY['private.training_links'::regclass,'private.training_link_presentations'::regclass] LOOP
    IF has_table_privilege('authenticated',t,'SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege('anon',t,'SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege('service_role',t,'SELECT,INSERT,UPDATE,DELETE')
       OR NOT EXISTS (SELECT FROM pg_class WHERE oid=t AND relrowsecurity) THEN
      RAISE EXCEPTION 'Invalid training link access on %',t;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('authenticated',f,'EXECUTE')
    OR has_function_privilege('anon',f,'EXECUTE')
    OR has_function_privilege('authenticated',a,'EXECUTE')
    OR has_function_privilege('anon',a,'EXECUTE')
    OR NOT has_function_privilege('service_role',a,'EXECUTE')
    OR position('private.training_links' IN pg_get_functiondef(
       'private.training_scheduler_candidates_v2(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure))=0
    THEN RAISE EXCEPTION 'Invalid training link runtime'; END IF;
END
$$;
