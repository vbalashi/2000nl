DO $membership$
DECLARE
  routine regprocedure;
  args text;
BEGIN
  FOR routine, args IN VALUES
    ('private.add_entry_to_user_list_core_v1(uuid,uuid,uuid)'::regprocedure, 'p_user_id,p_entry_id'),
    ('public.confirm_words_bulk_collection_v1(uuid)'::regprocedure, 'principal,entry_row.id'),
    ('public.get_user_list_memberships_for_entries(uuid,uuid[])'::regprocedure, 'p_user_id,entry.id'),
    ('public.get_word_list_summary(uuid,uuid,text)'::regprocedure, 'p_user_id,entry.id')
  LOOP
    IF strpos(pg_get_functiondef(routine),format('private.entry_access_v1(%s,''collection'')',args))=0 THEN
      RAISE EXCEPTION 'db-contract-gate: collection and training authority not separated in %',routine;
    END IF;
  END LOOP;
END
$membership$;
