DO $$
BEGIN
  IF NOT has_function_privilege('authenticated','public.reserve_next_translation_training_card_v1(uuid,uuid,uuid)','execute')
    OR NOT has_function_privilege('authenticated','public.promote_next_translation_training_card_v1(uuid,uuid,uuid,text,bigint,text,uuid,text,uuid)','execute')
    OR has_function_privilege('anon','public.reserve_next_translation_training_card_v1(uuid,uuid,uuid)','execute')
    OR has_function_privilege('anon','public.promote_next_translation_training_card_v1(uuid,uuid,uuid,text,bigint,text,uuid,text,uuid)','execute')
    OR has_function_privilege('authenticated','private.project_translation_training_candidate_v1(uuid,uuid)','execute')
    OR has_function_privilege('authenticated','private.reserve_next_exercise_training_card_v1(uuid,uuid,uuid,text)','execute')
    OR has_function_privilege('authenticated','private.promote_next_exercise_training_card_v1(uuid,uuid,uuid,text,bigint,text,uuid,text,uuid,text)','execute')
  THEN RAISE EXCEPTION 'Invalid sentence reservation RPC privileges';
  END IF;
END;
$$;
