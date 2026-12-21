BEGIN;

-- One row lock serializes turns per learner. The snapshot and the associated
-- answer receipt commit together, so no client needs to send a progress blob.
CREATE TABLE private.word_games_progress (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  state jsonb NOT NULL DEFAULT '{"seen":{},"replayed":{},"difficult":{},"turn":0}'::jsonb
);

CREATE TABLE private.word_games_answers (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  attempt_id uuid NOT NULL,
  turn bigint NOT NULL CHECK (turn BETWEEN 1 AND 9007199254740991),
  question_id text COLLATE "C" NOT NULL CHECK (question_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  skill_key text COLLATE "C" NOT NULL CHECK (skill_key ~ '^g1-[0-9a-f]{32}$'),
  result text NOT NULL CHECK (result IN ('yes', 'miss', 'hint')),
  answered_at timestamptz NOT NULL,
  training_day date NOT NULL,
  PRIMARY KEY (user_id, attempt_id),
  UNIQUE (user_id, turn)
);

ALTER TABLE private.word_games_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.word_games_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.word_games_progress, private.word_games_answers
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.word_games_progress_v1()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  learner uuid := auth.uid();
BEGIN
  IF learner IS NULL OR NOT coalesce(private.api_session_allowed_v1(true), false)
    OR NOT coalesce(private.admission_allowed(learner), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce(
    (SELECT state FROM private.word_games_progress WHERE user_id = learner),
    '{"seen":{},"replayed":{},"difficult":{},"turn":0}'::jsonb
  );
END;
$$;

CREATE FUNCTION public.word_games_answer_v1(
  p_attempt_id uuid, p_question_id text, p_skill_key text, p_result text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  learner uuid := auth.uid();
  snapshot jsonb;
  receipt private.word_games_answers%ROWTYPE;
  next_turn bigint;
  answered timestamptz;
  study_day date;
BEGIN
  IF learner IS NULL OR NOT coalesce(private.api_session_allowed_v1(true), false)
    OR NOT coalesce(private.admission_allowed(learner), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  IF p_attempt_id IS NULL OR p_question_id IS NULL OR p_skill_key IS NULL OR p_result IS NULL
    OR p_question_id COLLATE "C" !~ '^[A-Za-z0-9_-]{1,128}$'
    OR p_skill_key COLLATE "C" !~ '^g1-[0-9a-f]{32}$'
    OR p_result NOT IN ('yes', 'miss', 'hint') THEN
    RAISE EXCEPTION 'invalid_word_games_answer' USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.word_games_progress (user_id) VALUES (learner)
  ON CONFLICT (user_id) DO NOTHING;
  SELECT state INTO STRICT snapshot FROM private.word_games_progress
  WHERE user_id = learner FOR UPDATE;

  SELECT * INTO receipt FROM private.word_games_answers
  WHERE user_id = learner AND attempt_id = p_attempt_id;
  IF FOUND THEN
    IF (receipt.question_id, receipt.skill_key, receipt.result)
       IS DISTINCT FROM (p_question_id, p_skill_key, p_result) THEN
      RAISE EXCEPTION 'word_games_attempt_conflict' USING ERRCODE = 'PT409';
    END IF;
    -- A delayed delivery of a previous event must not rewind the caller.
    RETURN snapshot;
  END IF;

  next_turn := (snapshot->>'turn')::bigint + 1;
  answered := clock_timestamp();
  study_day := (answered AT TIME ZONE private.training_user_timezone_v1(learner))::date;
  INSERT INTO private.word_games_answers
    (user_id, attempt_id, turn, question_id, skill_key, result, answered_at, training_day)
  VALUES (learner, p_attempt_id, next_turn, p_question_id, p_skill_key, p_result, answered, study_day);

  -- The first answer is immutable per question. Related questions can share
  -- a difficulty, which clears on an unaided success on a later local day.
  snapshot := jsonb_set(snapshot, '{turn}', to_jsonb(next_turn));
  IF (snapshot->'seen') ? p_question_id THEN
    snapshot := jsonb_set(snapshot, ARRAY['replayed', p_question_id], to_jsonb(next_turn));
  ELSE
    snapshot := jsonb_set(snapshot, ARRAY['seen', p_question_id], to_jsonb(p_result = 'yes'));
  END IF;
  IF p_result <> 'yes' THEN
    snapshot := jsonb_set(snapshot, ARRAY['difficult', p_skill_key], jsonb_build_object(
      'id', p_question_id, 'day', to_char(study_day, 'YYYY-MM-DD'), 'at', next_turn, 'status', p_result
    ));
  ELSIF study_day > (snapshot #>> ARRAY['difficult', p_skill_key, 'day'])::date THEN
    snapshot := snapshot #- ARRAY['difficult', p_skill_key];
  END IF;

  UPDATE private.word_games_progress SET state = snapshot WHERE user_id = learner;
  RETURN snapshot;
END;
$$;

REVOKE ALL ON FUNCTION public.word_games_progress_v1(),
  public.word_games_answer_v1(uuid, text, text, text) FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.word_games_progress_v1(),
  public.word_games_answer_v1(uuid, text, text, text) TO authenticated;

-- A compact first-party picker. Reuse the Library's authorization for active,
-- shared and personal entries, without fetching full articles or examples.
CREATE FUNCTION public.word_games_library_v1()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  learner uuid := auth.uid();
  prefs jsonb;
  selection jsonb;
  result jsonb;
BEGIN
  IF learner IS NULL OR NOT coalesce(private.api_session_allowed_v1(true), false)
    OR NOT coalesce(private.admission_allowed(learner), false) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  SELECT material_preferences INTO prefs FROM public.user_settings WHERE user_id = learner;
  IF coalesce(prefs->'learningLanguages', '[]'::jsonb) <> '[]'::jsonb
    AND NOT (prefs->'learningLanguages' @> '[{"code":"nl","paused":false}]'::jsonb) THEN
    RETURN '[]'::jsonb;
  END IF;
  selection := jsonb_build_object('dictionaryIds', NULL, 'materialSelection',
    jsonb_build_object('schemaVersion', 1, 'allowedLanguageCodes', jsonb_build_array('nl'),
      'disabledDictionaryIds', coalesce(prefs->'disabledDictionaryIds', '[]'::jsonb)));
  WITH visible AS MATERIALIZED (
    SELECT e.id, e.headword, e.part_of_speech, e.gender, e.meaning_id,
      private.library_entry_group_id_v1(e.id) AS gid
    FROM private.library_category_entry_ids_v1(learner, selection) a
    JOIN private.active_word_entries e ON e.id = a.entry_id
    WHERE e.language_code = 'nl' AND NOT private.is_pointer_only_dictionary_entry_v1(e.raw)
      AND NOT private.dictionary_entry_reference_only_v1(e.management_kind, e.raw)
  ), articles AS (
    SELECT gid, min(headword) AS word, array_agg(id ORDER BY meaning_id, id) AS ids,
      array_agg(DISTINCT part_of_speech) FILTER (WHERE part_of_speech IS NOT NULL) AS parts,
      CASE WHEN count(gender) = count(*) AND min(gender) = max(gender) THEN min(gender) END AS article
    FROM visible WHERE gid IS NOT NULL GROUP BY gid
  )
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id', a.gid, 'word', a.word, 'article', a.article, 'parts', a.parts, 'entryIds', a.ids,
    'translation', left(e.raw#>>'{meanings,0,definition}', 160)
  )) ORDER BY lower(a.word), a.gid), '[]'::jsonb) INTO result
  FROM articles a JOIN private.active_word_entries e ON e.id = a.ids[1];
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.word_games_library_v1()
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.word_games_library_v1() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
