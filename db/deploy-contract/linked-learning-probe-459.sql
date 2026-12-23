DO $$
DECLARE
  helper regprocedure;
  routine regprocedure;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='private.training_links'::regclass
      AND attname='use_in_collections' AND attnotnull AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Invalid learning alias boundary';
  END IF;
  FOREACH helper IN ARRAY ARRAY[
    'private.learning_entry_v1(uuid,uuid)'::regprocedure,
    'private.lock_linked_learning_v1(uuid,uuid)'::regprocedure,
    'private.progress_links_v1(uuid,text,jsonb)'::regprocedure
  ] LOOP
    IF has_function_privilege('authenticated',helper,'EXECUTE')
      OR has_function_privilege('anon',helper,'EXECUTE')
      OR has_function_privilege('service_role',helper,'EXECUTE') THEN
      RAISE EXCEPTION 'Exposed linked learning helper %',helper;
    END IF;
  END LOOP;
  FOREACH routine IN ARRAY ARRAY[
    'private.training_scheduler_candidates_v2(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
    'private.training_recipe_eligible_cards_v1(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure
  ] LOOP
    IF position('use_in_collections' IN pg_get_functiondef(routine))=0 THEN
      RAISE EXCEPTION 'Missing linked learning guard for %',routine;
    END IF;
  END LOOP;
  FOREACH routine IN ARRAY ARRAY[
    'public.perform_platform_v2_card_action_as_principal(uuid,text,uuid,text,text,uuid,text,text,uuid,jsonb,text,text,uuid)'::regprocedure,
    'public.resume_meaning_learning_as_principal_v1(uuid,uuid,text,uuid)'::regprocedure,
    'private.convert_meaning_exclusion_to_known_v1(uuid)'::regprocedure,
    'public.perform_training_headword_exclusion_as_principal_v1(uuid,text,uuid,uuid,text,uuid,uuid)'::regprocedure
  ] LOOP
    IF position('private.lock_linked_learning_v1' IN pg_get_functiondef(routine))=0 THEN
      RAISE EXCEPTION 'Missing linked mutation boundary for %',routine;
    END IF;
  END LOOP;
  FOREACH routine IN ARRAY ARRAY[
    'public.get_word_progress_v1(text,uuid[],uuid,uuid)'::regprocedure,
    'public.get_training_material_progress_v1(text)'::regprocedure
  ] LOOP
    IF position('private.progress_links_v1' IN pg_get_functiondef(routine))=0 THEN
      RAISE EXCEPTION 'Missing linked progress projection for %',routine;
    END IF;
  END LOOP;
END $$;
