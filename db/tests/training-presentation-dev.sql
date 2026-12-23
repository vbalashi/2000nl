-- Disposable fixture with applied links, enabled dictionaries and first-party users.
BEGIN;
SET LOCAL plpgsql.check_asserts = on;
DO $$
DECLARE
  r record;
  sid uuid;
  first_read jsonb;
  n integer := 0;
  event uuid;
BEGIN
  ASSERT NOT has_function_privilege('anon','public.training_presentation(uuid,uuid,text,uuid)','EXECUTE');
  ASSERT has_function_privilege('authenticated','public.training_presentation(uuid,uuid,text,uuid)','EXECUTE');
  FOR r IN
    SELECT DISTINCT ON (l.user_id) l.*,s.card_type_id dir,s.state_revision rev,w.dictionary_id dict
    FROM private.training_links l JOIN public.user_card_status s
      ON s.user_id=l.user_id AND s.entry_id=l.target_entry_id
    JOIN public.word_entries w ON w.id=l.source_entry_id
    WHERE s.card_type_id='word-to-definition'
    ORDER BY l.user_id,l.source_entry_id
  LOOP
    n:=n+1;
    sid:=gen_random_uuid();
    INSERT INTO auth.sessions(id,user_id,created_at) VALUES(sid,r.user_id,now());
    PERFORM set_config('request.jwt.claim.sub',r.user_id::text,true);
    PERFORM set_config('request.jwt.claim.session_id',sid::text,true);
    first_read:=public.training_presentation(r.user_id,r.target_entry_id,r.dir,r.rev);
    ASSERT first_read->>'entryId'=r.target_entry_id::text, 'initial canonical';
    INSERT INTO public.user_card_action_events(user_id,entry_id,card_type_id,action,action_payload_hash)
      VALUES(r.user_id,r.target_entry_id,r.dir,'mark-known',md5(sid::text)) RETURNING id INTO event;
    INSERT INTO private.training_link_presentations(event_id,user_id,target_entry_id,card_type_id,run_id,displayed_entry_id)
      VALUES(event,r.user_id,r.target_entry_id,r.dir,r.run_id,r.target_entry_id);
    first_read:=public.training_presentation(r.user_id,r.target_entry_id,r.dir,r.rev);
    ASSERT first_read->>'entryId'=r.source_entry_id::text, 'alternate';
    ASSERT jsonb_typeof(first_read->'sourceVersion')='number';
    ASSERT first_read=public.training_presentation(r.user_id,r.target_entry_id,r.dir,r.rev);
    ASSERT public.training_presentation(r.user_id,r.target_entry_id,r.dir,gen_random_uuid()) IS NULL;
    ASSERT public.training_presentation(r.user_id,r.target_entry_id,NULL,r.rev) IS NULL;
    PERFORM set_config('request.jwt.claim.session_id',gen_random_uuid()::text,true);
    ASSERT public.training_presentation(r.user_id,r.target_entry_id,r.dir,r.rev) IS NULL;
    PERFORM set_config('request.jwt.claim.session_id',sid::text,true);
    PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
    ASSERT public.training_presentation(r.user_id,r.target_entry_id,r.dir,r.rev) IS NULL;
    PERFORM set_config('request.jwt.claim.sub',r.user_id::text,true);
    UPDATE public.user_settings SET material_preferences=jsonb_set(material_preferences,
      '{disabledDictionaryIds}',jsonb_build_array(r.dict)) WHERE user_id=r.user_id;
    ASSERT public.training_presentation(r.user_id,r.target_entry_id,r.dir,r.rev)->>'entryId'=r.target_entry_id::text;
    ASSERT public.read_platform_v2_training_group(r.user_id,r.source_entry_id)->>'error'='entry_not_accessible';
    UPDATE public.user_settings SET material_preferences=jsonb_set(material_preferences,
      '{disabledDictionaryIds}','[]') WHERE user_id=r.user_id;
    DELETE FROM public.dictionary_entitlements WHERE subject_type='user' AND subject_key=r.user_id::text AND dictionary_id=r.dict;
    ASSERT public.training_presentation(r.user_id,r.target_entry_id,r.dir,r.rev)->>'entryId'=r.target_entry_id::text;
  END LOOP;
  ASSERT n>0;
  RAISE NOTICE 'Presentation access verified for % learners',n;
END
$$;
ROLLBACK;
