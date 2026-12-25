BEGIN;

-- Both generations of consumers use NULL for the absence of a tier filter.
-- Visibility, ownership and training eligibility remain with those consumers.
CREATE OR REPLACE FUNCTION private.free_training_collection_v1(p_user uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT NULL::uuid
$$;
CREATE OR REPLACE FUNCTION private.free_training_collections_v2(p_user uuid)
RETURNS uuid[] LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT NULL::uuid[]
$$;

-- Preserve pagination, authorization, grants and return shapes on legacy RPCs.
DO $upgrade$
DECLARE
  routine regprocedure;
  definition text;
  updated text;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'public.fetch_library_collection_entries(uuid,text,jsonb,text,text,integer,integer)'::regprocedure,
    'public.fetch_words_for_list_gated(uuid,text,text,text,boolean,boolean,boolean,integer,integer)'::regprocedure,
    'public.search_dictionary_entries_v2(text,text,uuid[],uuid,text,text,boolean,integer,integer,boolean,boolean)'::regprocedure,
    'public.search_word_entries_gated(text,text,boolean,boolean,boolean,integer,integer,text,uuid[])'::regprocedure
  ] LOOP
    definition := pg_get_functiondef(routine);
    updated := replace(definition,
      $old$maximum := CASE WHEN public.get_user_tier(principal) IN ('premium','admin') THEN NULL ELSE 100 END;$old$,
      'maximum := NULL;');
    updated := replace(updated,
      $old$v_max_allowed := CASE WHEN v_tier IN ('premium', 'admin') THEN NULL ELSE 100 END;$old$,
      'v_max_allowed := NULL;');
    IF updated = definition OR strpos(updated, 'ELSE 100 END') > 0 THEN
      RAISE EXCEPTION 'Unexpected library limit in %', routine;
    END IF;
    EXECUTE updated;
  END LOOP;
END
$upgrade$;

-- Stop accounting on every write path. Leave the historical counts untouched.
DROP TRIGGER track_personal_meaning_usage ON public.word_entries;
DROP TRIGGER track_personal_dictionary_owner ON public.dictionaries;
DROP FUNCTION private.track_personal_meaning_v1();
DROP FUNCTION private.track_personal_dictionary_owner_v1();
DROP FUNCTION private.adjust_personal_meaning_usage_v1(uuid,uuid,integer);

CREATE OR REPLACE FUNCTION private.read_assistant_allowances_v1(p_user uuid,p_allow_sandbox boolean,p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  WITH availability AS (
    SELECT coalesce(a.ai_replies,d.ai_replies) AS ai_replies,
      coalesce(a.dictations,d.dictations) AS dictations,
      private.manual_premium_until_v1(p_user,p_at) AS manual_until,
      coalesce(s.subscription_tier IN ('premium','admin'),false) AS legacy_premium
    FROM private.assistant_allowance_defaults d
    LEFT JOIN private.assistant_allowance_accounts a ON a.user_id=p_user
    LEFT JOIN public.user_settings s ON s.user_id=p_user
    WHERE d.singleton
  ), expired AS (
    SELECT count(*) FILTER (WHERE feature='ai_reply') AS ai_replies,
      count(*) FILTER (WHERE feature='dictation') AS dictations
    FROM private.assistant_allowance_operations
    WHERE user_id=p_user AND state='reserved' AND expires_at<=p_at AND charged
  )
  SELECT jsonb_build_object(
    'premium', legacy_premium OR manual_until IS NOT NULL OR private.learner_group_premium_v1(p_user) OR
      (private.paddle_live_access_v1(p_user)->>'active')::boolean OR
      CASE WHEN p_allow_sandbox IS TRUE THEN (private.paddle_sandbox_access_v1(p_user)->>'active')::boolean ELSE false END,
    'manualUntil',manual_until,
    'aiRepliesRemaining',availability.ai_replies+expired.ai_replies,
    'dictationsRemaining',availability.dictations+expired.dictations
  )
  FROM availability CROSS JOIN expired;
$$;

CREATE OR REPLACE FUNCTION public.read_assistant_allowances_v1(p_user uuid,p_allow_sandbox boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN (public.get_access_policy()->>'commercialEnabled')::boolean
    THEN private.read_assistant_allowances_v1(p_user,p_allow_sandbox,statement_timestamp())
    ELSE '{"commercialEnabled":false}'::jsonb END
  WHERE p_user IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.reserve_assistant_allowance_v1(p_user uuid,p_feature text,p_operation uuid,p_allow_sandbox boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE at_time timestamptz; snapshot jsonb; charge boolean;
BEGIN
  IF p_user IS NULL OR p_operation IS NULL OR p_feature IS NULL OR p_feature NOT IN ('ai_reply','dictation') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023';
  END IF;
  IF NOT (public.get_access_policy()->>'commercialEnabled')::boolean THEN
    RETURN jsonb_build_object('decision','reserved','commercialEnabled',false);
  END IF;
  INSERT INTO private.assistant_allowance_accounts (user_id,ai_replies,dictations)
    SELECT p_user,d.ai_replies,d.dictations FROM private.assistant_allowance_defaults d WHERE d.singleton
    ON CONFLICT (user_id) DO NOTHING;
  PERFORM 1 FROM private.assistant_allowance_accounts WHERE user_id=p_user FOR UPDATE;
  at_time:=clock_timestamp();

  WITH released AS (
    UPDATE private.assistant_allowance_operations SET state='released'
      WHERE user_id=p_user AND state='reserved' AND expires_at<=at_time
      RETURNING charged,feature
  ), credits AS (
    SELECT count(*) FILTER (WHERE charged AND feature='ai_reply') AS ai_replies,
      count(*) FILTER (WHERE charged AND feature='dictation') AS dictations
    FROM released
  )
  UPDATE private.assistant_allowance_accounts a
  SET ai_replies=a.ai_replies+c.ai_replies,dictations=a.dictations+c.dictations
  FROM credits c WHERE a.user_id=p_user AND (c.ai_replies>0 OR c.dictations>0);

  snapshot:=private.read_assistant_allowances_v1(p_user,p_allow_sandbox,at_time);
  IF EXISTS(SELECT 1 FROM private.assistant_allowance_operations WHERE user_id=p_user AND operation_id=p_operation) THEN
    RETURN snapshot||jsonb_build_object('decision','duplicate');
  END IF;
  charge:=NOT (snapshot->>'premium')::boolean;
  IF charge AND (CASE p_feature WHEN 'ai_reply' THEN snapshot->>'aiRepliesRemaining'
                             ELSE snapshot->>'dictationsRemaining' END)::integer=0 THEN
    RETURN snapshot||jsonb_build_object('decision','exhausted');
  END IF;
  INSERT INTO private.assistant_allowance_operations (user_id,operation_id,feature,charged,state,expires_at)
    VALUES(p_user,p_operation,p_feature,charge,'reserved',at_time+interval '20 minutes');
  IF charge THEN
    UPDATE private.assistant_allowance_accounts
    SET ai_replies=ai_replies-CASE p_feature WHEN 'ai_reply' THEN 1 ELSE 0 END,
        dictations=dictations-CASE p_feature WHEN 'dictation' THEN 1 ELSE 0 END
    WHERE user_id=p_user;
    snapshot:=private.read_assistant_allowances_v1(p_user,p_allow_sandbox,at_time);
  END IF;
  RETURN snapshot||jsonb_build_object('decision','reserved');
END;
$$;


NOTIFY pgrst, 'reload schema';
COMMIT;
