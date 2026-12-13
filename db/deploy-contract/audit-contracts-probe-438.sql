DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.support_request_events'::regclass
      AND conname = 'support_request_events_payload_check' AND convalidated
      AND pg_get_constraintdef(oid) LIKE '%24062%72062%'
  ) THEN
    RAISE EXCEPTION 'DB436 conversation payload bounds are missing';
  END IF;
  IF position('idempotency_conflict' IN pg_get_functiondef(
       'public.start_support_request_run_v1(uuid,uuid,text,uuid,uuid,inet,text)'::regprocedure)) = 0
    OR position('to_jsonb(current_candidate.id) IS DISTINCT FROM' IN pg_get_functiondef(
       'public.update_support_request_v2(uuid,jsonb,text,text,uuid,uuid,inet,text)'::regprocedure)) = 0
    OR position('to_jsonb(current_candidate.revision) IS DISTINCT FROM' IN pg_get_functiondef(
       'public.update_support_request_v2(uuid,jsonb,text,text,uuid,uuid,inet,text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'DB437 Support replay or candidate checks are missing';
  END IF;
  IF position('personal_dictionary_identity' IN pg_get_functiondef(
       'public.admin_update_dictionary_metadata_v1(uuid,jsonb,jsonb,uuid,uuid,inet,text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'DB438 personal dictionary protection is missing';
  END IF;
END $$;
