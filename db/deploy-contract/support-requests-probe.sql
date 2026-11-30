DO $$
DECLARE
  relation text;
  role_name text;
  rpc text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'public.support_requests',
    'public.support_request_attachments',
    'public.support_dictation_quota'
  ]
  LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = relation::regclass) THEN
      RAISE EXCEPTION 'Support table RLS disabled';
    END IF;
    FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
      IF has_table_privilege(role_name, relation, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         OR has_any_column_privilege(role_name, relation, 'SELECT,INSERT,UPDATE,REFERENCES') THEN
        RAISE EXCEPTION 'Support table exposed to a learner role';
      END IF;
    END LOOP;
  END LOOP;

  FOREACH rpc IN ARRAY ARRAY[
    'public.submit_support_request_v1(uuid,uuid,text,jsonb,jsonb)',
    'public.update_support_request_v1(uuid,text,boolean,text,uuid,uuid,inet,text)',
    'public.reserve_support_dictation_v1(uuid)'
  ]
  LOOP
    IF has_function_privilege('anon', rpc, 'EXECUTE')
       OR has_function_privilege('authenticated', rpc, 'EXECUTE')
       OR NOT has_function_privilege('service_role', rpc, 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected support RPC privileges';
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'support-attachments'
      AND name = id
      AND public IS FALSE
      AND file_size_limit = 10485760
      AND allowed_mime_types @> ARRAY['image/png', 'image/jpeg', 'image/webp']
      AND allowed_mime_types <@ ARRAY['image/png', 'image/jpeg', 'image/webp']
  ) THEN
    RAISE EXCEPTION 'Invalid support attachment bucket settings';
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.support_requests'::regclass
      AND tgname = 'operator_support_request_event' AND tgenabled = 'O'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'private.operator_notification_events'::regclass
      AND attname = 'support_request_id' AND NOT attisdropped
  ) OR to_regclass('private.operator_one_active_support_route') IS NULL THEN
    RAISE EXCEPTION 'Support Telegram queue is missing';
  END IF;
END;
$$;
