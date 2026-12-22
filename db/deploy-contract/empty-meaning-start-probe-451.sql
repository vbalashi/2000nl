DO $probe$
DECLARE
  receipts regclass := 'private.empty_training_start_receipts'::regclass;
  guard regprocedure := 'private.guard_training_start_generation(uuid,uuid,bigint,boolean)'::regprocedure;
  routine regprocedure;
  principal text;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = receipts)
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = receipts AND contype = 'p'
      AND pg_get_constraintdef(oid) = 'PRIMARY KEY (user_id, request_id, is_exercise)')
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = receipts AND contype = 'f'
      AND confrelid = 'auth.users'::regclass AND confdeltype = 'c')
    OR strpos(pg_get_functiondef(guard), 'private.empty_training_start_receipts') = 0 THEN
    RAISE EXCEPTION 'DB451 empty training receipt contract mismatch';
  END IF;
  FOREACH principal IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','supabase_auth_admin'] LOOP
    IF has_table_privilege(principal, receipts, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
      RAISE EXCEPTION 'DB451 exposed empty training receipts to %', principal;
    END IF;
  END LOOP;
  FOREACH routine IN ARRAY ARRAY[
    'private.claim_training_session_start_v1(uuid,text[],uuid,text,text,jsonb,text,uuid)'::regprocedure,
    'private.claim_training_session_start_v1(uuid,text[],uuid,text,text,jsonb,text,uuid,integer)'::regprocedure
  ] LOOP
    IF has_function_privilege('authenticated', routine, 'EXECUTE')
      OR strpos(pg_get_functiondef(routine), 'INSERT INTO private.empty_training_start_receipts') = 0
      OR strpos(pg_get_functiondef(routine), 'EXCEPTION WHEN SQLSTATE ''P0451''') = 0 THEN
      RAISE EXCEPTION 'DB451 missing protected meaning start in %', routine;
    END IF;
  END LOOP;
END
$probe$;
