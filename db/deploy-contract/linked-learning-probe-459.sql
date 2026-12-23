DO $$
DECLARE
  helper regprocedure:='private.learning_entry_v1(uuid,uuid)'::regprocedure;
  routine regprocedure;
BEGIN
  IF has_function_privilege('authenticated',helper,'EXECUTE')
    OR has_function_privilege('anon',helper,'EXECUTE')
    OR has_function_privilege('service_role',helper,'EXECUTE')
    OR NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='private.training_links'::regclass
      AND attname='use_in_collections' AND attnotnull AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Invalid learning alias boundary';
  END IF;
  FOREACH routine IN ARRAY ARRAY[
    'private.training_scheduler_candidates_v2(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
    'private.training_recipe_eligible_cards_v1(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
    'public.perform_platform_v2_card_action_as_principal(uuid,text,uuid,text,text,uuid,text,text,uuid,jsonb,text,text,uuid)'::regprocedure
  ] LOOP
    IF position('use_in_collections' IN pg_get_functiondef(routine))=0 THEN
      RAISE EXCEPTION 'Missing linked learning guard for %',routine;
    END IF;
  END LOOP;
END $$;
