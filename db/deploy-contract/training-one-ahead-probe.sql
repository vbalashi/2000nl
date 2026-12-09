DO $$
DECLARE
  reservation_table regclass := 'private.training_next_card_permits'::regclass;
  signature text;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = reservation_table)
     OR has_table_privilege('anon', reservation_table, 'SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('authenticated', reservation_table, 'SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('service_role', reservation_table, 'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Unexpected next training card permit table permissions';
  END IF;
  FOREACH signature IN ARRAY ARRAY[
    'public.reserve_next_training_card_v1(uuid,uuid,uuid,text,bigint,text)',
    'public.promote_next_training_card_v1(uuid,uuid,uuid,text,bigint,text,uuid)'
  ] LOOP
    IF has_function_privilege('anon', signature, 'EXECUTE')
       OR has_function_privilege('service_role', signature, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', signature, 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected next training card RPC permission: %', signature;
    END IF;
  END LOOP;
END;
$$;
