DO $probe$
BEGIN
  IF to_regclass('private.starter_training_languages') IS NULL
    OR to_regclass('private.starter_training_language_initializations') IS NULL
    OR has_table_privilege('authenticated','private.starter_training_languages','SELECT,INSERT,UPDATE')
    OR has_table_privilege('authenticated','private.starter_training_language_initializations','SELECT,INSERT,UPDATE')
    OR has_function_privilege('authenticated','private.queue_starter_language_v1(uuid,text)','EXECUTE')
    OR has_function_privilege('anon','public.select_starter_training_language_v1(text)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.select_starter_training_language_v1(text)','EXECUTE') THEN
    RAISE EXCEPTION 'multilingual_starter_contract_failed';
  END IF;
END
$probe$;
