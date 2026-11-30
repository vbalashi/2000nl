DO $$
DECLARE
  definition text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO definition
  FROM pg_constraint
  WHERE conrelid = 'public.assistant_reply_feedback'::regclass
    AND conname = 'assistant_feedback_chat_history_check'
    AND convalidated;
  IF definition IS NULL OR definition !~ 'jsonb_array_length\(chat_history\) >= 1'
    OR definition ~ 'jsonb_array_length\(chat_history\).*(<=|BETWEEN)' THEN
    RAISE EXCEPTION 'Full assistant feedback history constraint missing';
  END IF;
END;
$$;
