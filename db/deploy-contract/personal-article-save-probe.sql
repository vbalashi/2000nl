DO $probe$
DECLARE
  routine regprocedure;
  receipts regclass := 'private.personal_article_save_receipts'::regclass;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'public.read_personal_article_editor_v1(uuid)'::regprocedure,
    'public.read_personal_article_save_receipt_v1(uuid)'::regprocedure,
    'public.save_personal_article_v2(uuid,text,text,text,text,jsonb,uuid,jsonb)'::regprocedure
  ] LOOP
    IF NOT has_function_privilege('authenticated',routine,'EXECUTE')
      OR has_function_privilege('anon',routine,'EXECUTE')
      OR has_function_privilege('service_role',routine,'EXECUTE')
      OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = routine) THEN
      RAISE EXCEPTION 'Personal article client RPC privileges changed: %', routine;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = receipts)
    OR has_table_privilege('authenticated',receipts,'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('anon',receipts,'SELECT,INSERT,UPDATE,DELETE')
    OR has_function_privilege('authenticated','private.personal_article_editor_snapshot_v1(uuid,uuid,boolean)','EXECUTE')
    OR has_function_privilege('anon','private.personal_article_editor_snapshot_v1(uuid,uuid,boolean)','EXECUTE')
    OR has_function_privilege('authenticated','private.write_personal_article_v2(text,text,text,jsonb,uuid,jsonb,text[])','EXECUTE')
    OR has_function_privilege('anon','private.write_personal_article_v2(text,text,text,jsonb,uuid,jsonb,text[])','EXECUTE') THEN
    RAISE EXCEPTION 'Personal article private storage or snapshot privilege changed';
  END IF;
END
$probe$;
