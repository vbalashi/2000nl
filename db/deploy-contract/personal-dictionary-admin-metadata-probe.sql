BEGIN;

DO $$
DECLARE
  learner uuid := gen_random_uuid();
  operator_id uuid := gen_random_uuid();
  personal_id uuid;
  other_dictionary_id uuid;
  rejected_request uuid := gen_random_uuid();
  visibility_request uuid := gen_random_uuid();
  original jsonb;
  desired jsonb;
  result jsonb;
  attempt jsonb;
  old_visibility text;
  old_publication text;
  saved_entry uuid;
BEGIN
  INSERT INTO public.languages(code, name) VALUES ('en', 'English') ON CONFLICT (code) DO NOTHING;
  INSERT INTO auth.users(id, email)
  VALUES (learner, learner || '@test.local'), (operator_id, operator_id || '@test.local');
  INSERT INTO auth.sessions(id, user_id, created_at) VALUES (learner, learner, now());
  INSERT INTO public.admin_operators(email, user_id, is_active, permissions)
  VALUES (operator_id || '@test.local', operator_id, true, private.admin_owner_permissions_v1());
  PERFORM set_config('request.jwt.claim.sub', learner::text, true);
  PERFORM set_config('request.jwt.claim.session_id', learner::text, true);
  SET LOCAL ROLE authenticated;
  personal_id := public.ensure_user_dictionary(learner, 'nl');
  RESET ROLE;

  SELECT jsonb_build_object('slug', slug, 'languageCode', language_code, 'kind', kind,
    'visibility', admin_visibility), visibility, publication_state
  INTO STRICT original, old_visibility, old_publication
  FROM public.dictionaries WHERE id = personal_id;
  IF EXISTS (SELECT 1 FROM public.word_entries WHERE dictionary_id = personal_id) THEN
    RAISE EXCEPTION 'expected an empty personal dictionary';
  END IF;

  FOR attempt IN SELECT value FROM jsonb_array_elements(
    '[{"kind":"curated"},{"slug":"new-key"},{"languageCode":"en"}]'::jsonb
  ) LOOP
    SET LOCAL ROLE service_role;
    result := public.admin_update_dictionary_metadata_v1(personal_id, original,
      original || attempt, operator_id, rejected_request, NULL, 'integration test');
    RESET ROLE;
    IF result IS DISTINCT FROM '{"error":"personal_dictionary_identity"}'::jsonb THEN
      RAISE EXCEPTION 'personal dictionary identity must be protected (% returned %)', attempt, result;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.admin_audit_events WHERE request_id = rejected_request) THEN
    RAISE EXCEPTION 'a rejected change was audited as committed';
  END IF;

  desired := original || '{"visibility":"shared"}'::jsonb;
  SET LOCAL ROLE service_role;
  result := public.admin_update_dictionary_metadata_v1(personal_id, original, desired,
    operator_id, visibility_request, NULL, 'integration test');
  RESET ROLE;
  IF result IS DISTINCT FROM desired THEN
    RAISE EXCEPTION 'personal dictionary Admin visibility must remain editable';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dictionaries WHERE id = personal_id
    AND visibility = old_visibility AND publication_state = old_publication AND admin_visibility = 'shared') THEN
    RAISE EXCEPTION 'Admin visibility must preserve publication and reader visibility';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.admin_audit_events WHERE request_id = visibility_request
    AND action = 'dictionary.metadata.updated' AND outcome = 'success') THEN
    RAISE EXCEPTION 'missing audit for committed visibility change';
  END IF;

  SET LOCAL ROLE authenticated;
  result := public.save_personal_article_v2(gen_random_uuid(), NULL, 'nl', 'proef', 'zn',
    '[{"definition":"test meaning"}]'::jsonb, NULL, '{}'::jsonb);
  RESET ROLE;
  saved_entry := (result->'ids'->>0)::uuid;
  IF NOT EXISTS (SELECT 1 FROM public.word_entries WHERE id = saved_entry AND dictionary_id = personal_id) THEN
    RAISE EXCEPTION 'article must save to the original personal dictionary';
  END IF;

  -- A dictionary misclassified by an earlier release retains its canonical key.
  SET LOCAL ROLE authenticated;
  personal_id := public.ensure_user_dictionary(learner, 'en');
  RESET ROLE;
  UPDATE public.dictionaries SET kind = 'curated' WHERE id = personal_id
  RETURNING jsonb_build_object('slug', slug, 'languageCode', language_code,
    'kind', kind, 'visibility', admin_visibility) INTO original;
  SET LOCAL ROLE service_role;
  result := public.admin_update_dictionary_metadata_v1(personal_id, original,
    original || '{"slug":"new-key"}'::jsonb, operator_id, gen_random_uuid(), NULL, 'integration test');
  IF result IS DISTINCT FROM '{"error":"personal_dictionary_identity"}'::jsonb THEN
    RAISE EXCEPTION 'a misclassified personal dictionary must retain its canonical key';
  END IF;
  desired := original || '{"kind":"user"}'::jsonb;
  result := public.admin_update_dictionary_metadata_v1(personal_id, original,
    desired, operator_id, gen_random_uuid(), NULL, 'integration test');
  RESET ROLE;
  IF result IS DISTINCT FROM desired THEN
    RAISE EXCEPTION 'the owner must be able to restore the type of an empty personal dictionary';
  END IF;

  INSERT INTO public.dictionaries(language_code, slug, name, owner_user_id)
  VALUES ('nl', 'test-' || gen_random_uuid(), 'Ordinary dictionary', learner)
  RETURNING id, jsonb_build_object('slug', slug, 'languageCode', language_code,
    'kind', kind, 'visibility', admin_visibility) INTO other_dictionary_id, original;
  desired := original || jsonb_build_object('slug', 'test-' || gen_random_uuid(), 'kind', 'user', 'languageCode', 'en');
  SET LOCAL ROLE service_role;
  result := public.admin_update_dictionary_metadata_v1(other_dictionary_id, original,
    desired, operator_id, gen_random_uuid(), NULL, 'integration test');
  RESET ROLE;
  IF result IS DISTINCT FROM desired THEN
    RAISE EXCEPTION 'identity of ordinary empty dictionary must remain editable';
  END IF;
END $$;

ROLLBACK;
