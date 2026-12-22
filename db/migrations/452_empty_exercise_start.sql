BEGIN;

-- Both guarded UI starts delegate to the scoped routines. The two older
-- unscoped starts share the exercise receipt namespace with those routines.
-- Extend all four planners after their existing lock and successful replay
-- check, preserving their direction, scope and request canonicalization.
DO $exercise$
DECLARE
  routine regprocedure;
  family text;
  body text;
  enter_marker constant text := 'v_filter := private.resolve_training_material_selection_v1(';
  exit_marker constant text := 'UPDATE public.training_sessions';
BEGIN
  FOR routine, family IN VALUES
    ('private.start_platform_v2_idiom_training_session_v1(uuid,text,text,uuid)'::regprocedure, 'idiom'),
    ('private.start_platform_v2_idiom_training_session_v2(uuid,text,text,uuid,uuid,text,text,jsonb,integer)'::regprocedure, 'idiom'),
    ('private.start_platform_v2_translation_training_session_v1(uuid,text,uuid)'::regprocedure, 'translation'),
    ('private.start_platform_v2_translation_training_session_v2(uuid,text,uuid,uuid,text,text,jsonb,integer)'::regprocedure, 'translation')
  LOOP
    body := pg_get_functiondef(routine);
    IF cardinality(string_to_array(body, enter_marker)) <> 2
      OR cardinality(string_to_array(body, exit_marker)) <> 2
      OR NOT (
        0 < strpos(body, 'pg_advisory_xact_lock')
        AND strpos(body, 'pg_advisory_xact_lock') < strpos(body, 'FROM public.training_exercise_run_start_receipts')
        AND strpos(body, 'FROM public.training_exercise_run_start_receipts') < strpos(body, enter_marker)
        AND strpos(body, enter_marker) < strpos(body, 'INSERT INTO public.training_sessions')
        AND strpos(body, 'INSERT INTO public.training_sessions') < strpos(body, 'INTO v_planned_new, v_planned_review, v_planned_total')
        AND strpos(body, 'INTO v_planned_new, v_planned_review, v_planned_total') < strpos(body, exit_marker)
        AND strpos(body, exit_marker) < strpos(body, 'INSERT INTO public.training_exercise_run_start_receipts')
      ) THEN
      RAISE EXCEPTION 'Unexpected exercise start in %', routine;
    END IF;

    body := replace(body, enter_marker, format($patch$SELECT request_hash INTO v_receipt.request_hash
      FROM private.empty_training_start_receipts
     WHERE user_id = p_user_id AND request_id = p_request_id AND is_exercise;
    IF FOUND THEN
        IF v_receipt.request_hash IS DISTINCT FROM v_request_hash THEN
            RAISE EXCEPTION %L;
        END IF;
        RETURN '{"runStatus":"empty","plannedTotal":0}'::jsonb;
    END IF;

    BEGIN
    $patch$, family || '_training_session_start_idempotency_conflict') || enter_marker);

    -- Inserting the provisional session fires the active-run trigger. Only
    -- an actual empty queue rolls the claim and its side effects back here.
    -- Other failures propagate, rolling back the whole start as before.
    body := replace(body, exit_marker, $patch$IF v_planned_total = 0 THEN
        RAISE EXCEPTION 'empty_exercise_queue' USING ERRCODE = 'P0452';
    END IF;
    EXCEPTION WHEN SQLSTATE 'P0452' THEN
        IF v_planned_total IS DISTINCT FROM 0 THEN RAISE; END IF;
        INSERT INTO private.empty_training_start_receipts(user_id, request_id, is_exercise, request_hash)
        VALUES (p_user_id, p_request_id, true, v_request_hash);
        RETURN '{"runStatus":"empty","plannedTotal":0}'::jsonb;
    END;

    $patch$ || exit_marker);
    EXECUTE body;
  END LOOP;
END
$exercise$;

COMMIT;
