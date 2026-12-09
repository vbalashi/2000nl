DO $$
BEGIN
  IF NOT has_function_privilege('authenticated','public.reserve_next_idiom_training_card_v1(uuid,uuid,uuid)','execute')
    OR NOT has_function_privilege('authenticated','public.promote_next_idiom_training_card_v1(uuid,uuid,uuid,text,bigint,text,uuid,text,uuid)','execute')
    OR has_function_privilege('anon','public.reserve_next_idiom_training_card_v1(uuid,uuid,uuid)','execute')
    OR has_function_privilege('anon','public.promote_next_idiom_training_card_v1(uuid,uuid,uuid,text,bigint,text,uuid,text,uuid)','execute')
    OR has_function_privilege('authenticated','private.project_idiom_training_candidate_v1(uuid,uuid)','execute')
  THEN RAISE EXCEPTION 'Invalid idiom reservation RPC privileges';
  END IF;
END;
$$;
