DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM private.new_learner_defaults WHERE singleton)
    OR NOT EXISTS (SELECT 1 FROM private.learner_feature_flags WHERE key = 'training_question_reminder')
    OR NOT has_function_privilege('authenticated', 'public.read_learner_configuration_v1()', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'public.choose_initial_learning_languages_v1(text[])', 'EXECUTE')
    OR has_function_privilege('anon', 'public.read_learner_configuration_v1()', 'EXECUTE')
    OR has_function_privilege('anon', 'public.choose_initial_learning_languages_v1(text[])', 'EXECUTE')
    OR has_table_privilege('authenticated', 'private.new_learner_defaults', 'SELECT,UPDATE')
    OR has_table_privilege('authenticated', 'private.learner_feature_flags', 'SELECT,UPDATE')
    OR has_table_privilege('authenticated', 'private.learner_feature_groups', 'SELECT,INSERT')
    OR has_table_privilege('authenticated', 'private.learner_feature_users', 'SELECT,INSERT')
    OR has_table_privilege('authenticated', 'private.pending_learning_language_choices', 'SELECT,UPDATE') THEN
    RAISE EXCEPTION 'learner_configuration_contract_failed';
  END IF;
END
$$;
