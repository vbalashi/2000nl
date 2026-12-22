DO $probe$
DECLARE
  target regprocedure := 'private.standalone_idiom_member_v1(uuid,uuid,uuid)'::regprocedure;
  routine regprocedure;
  marker text;
  relation regclass;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'private.standalone_idiom_registry'::regclass, 'private.active_standalone_idioms_v1'::regclass
  ] LOOP
    IF has_table_privilege('anon',relation,'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege('authenticated',relation,'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege('service_role',relation,'SELECT,INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'Invalid standalone idiom privileges on %', relation;
    END IF;
  END LOOP;
  IF has_function_privilege('anon',target,'EXECUTE')
    OR has_function_privilege('authenticated',target,'EXECUTE')
    OR has_function_privilege('service_role',target,'EXECUTE')
    OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=target AND prosecdef AND provolatile='s'
      AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp'])
    OR NOT EXISTS (SELECT FROM pg_class WHERE oid='private.standalone_idiom_registry'::regclass AND relrowsecurity) THEN
    RAISE EXCEPTION 'Invalid standalone idiom session guard';
  END IF;
  FOR routine, marker IN VALUES
    ('private.training_idiom_source_nodes_v1(uuid,text,uuid,text,jsonb)'::regprocedure,'private.active_standalone_idioms_v1'),
    ('private.validate_platform_v2_training_exercise_target_v1()'::regprocedure,'private.active_standalone_idioms_v1'),
    ('private.project_idiom_training_candidate_v1(uuid,uuid)'::regprocedure,'private.active_standalone_idioms_v1'),
    ('private.platform_v2_idiom_exercise_candidates_v2(uuid,text,integer,integer,uuid,text,text,jsonb)'::regprocedure,
       $m$source_nodes.expression_source_path='headword'$m$),
    ('public.read_platform_v2_training_exercise_target_v1(uuid,text)'::regprocedure,'private.standalone_idiom_member_v1'),
    ('private.reserve_next_exercise_training_card_v1(uuid,uuid,uuid,text)'::regprocedure,'private.standalone_idiom_member_v1'),
    ('private.training_idiom_session_response_v1(uuid,uuid)'::regprocedure,'private.standalone_idiom_member_v1'),
    ('public.read_platform_v2_idiom_training_session_next(uuid,uuid)'::regprocedure,'private.standalone_idiom_member_v1'),
    ('private.perform_platform_v2_idiom_exercise_action_v1(uuid,uuid,text,text,uuid,uuid,jsonb)'::regprocedure,
       'private.standalone_idiom_member_v1')
  LOOP
    IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=routine AND position(marker IN prosrc)>0) THEN
      RAISE EXCEPTION 'Incomplete standalone idiom support in %', routine;
    END IF;
  END LOOP;
END
$probe$;
