BEGIN;

-- A two-field conversation event adds 62 bytes around the message and UUID.
-- One UTF-8 character can take four bytes, or up to six after JSON escaping.
-- Keep the existing limit for all other payloads and for legacy event shapes.
ALTER TABLE public.support_request_events
  DROP CONSTRAINT support_request_events_payload_check,
  ADD CONSTRAINT support_request_events_payload_check CHECK (
    jsonb_typeof(payload) = 'object'
    AND (
      octet_length(payload::text) <= 16000
      OR (
        kind IN ('owner_message', 'agent_response')
        AND payload ?& ARRAY['run_id','text']
        AND payload - ARRAY['run_id','text'] = '{}'::jsonb
        AND payload->>'run_id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        AND jsonb_typeof(payload->'run_id') = 'string'
        AND jsonb_typeof(payload->'text') = 'string'
        AND CASE kind
          WHEN 'owner_message' THEN length(payload->>'text') <= 4000 AND octet_length(payload::text) <= 24062
          WHEN 'agent_response' THEN length(payload->>'text') <= 12000 AND octet_length(payload::text) <= 72062
        END
      ) IS TRUE
    )
  );

COMMIT;
