-- Disposable plain-PostgreSQL compatibility harness. Every row rolls back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.jwt.claim.role='service_role';
DO $test$
DECLARE
  learner uuid:=gen_random_uuid();
  other uuid:=gen_random_uuid();
  bank uuid[];
  other_word uuid;
  list uuid;
  material jsonb;
  article uuid;
  exclude_id uuid;
  dictionary uuid;
  modes text[]:=ARRAY['word-to-definition','definition-to-word'];
  preview jsonb;
  receipt jsonb;
  operation uuid;
  outdated uuid;
  memory jsonb;
  mark_id uuid;
  historic uuid;
  r regprocedure;
BEGIN
  FOREACH r IN ARRAY ARRAY[
    'public.prepare_words_known_as_principal_v1(uuid,uuid[],text,text,uuid[],jsonb,jsonb,boolean,text,text,text[])'::regprocedure,
    'public.confirm_words_known_as_principal_v1(uuid,uuid)'::regprocedure,
    'public.read_words_known_as_principal_v1(uuid,uuid)'::regprocedure,
    'public.undo_words_known_as_principal_v1(uuid,uuid)'::regprocedure
  ] LOOP
    ASSERT NOT has_function_privilege('authenticated',r,'execute');
    ASSERT NOT has_function_privilege('anon',r,'execute');
    ASSERT has_function_privilege('service_role',r,'execute');
  END LOOP;
  ASSERT NOT has_table_privilege('authenticated','private.words_known_plans','select,insert,update,delete');
  INSERT INTO auth.users(id,email) VALUES(learner,learner||'@example.invalid'),(other,other||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
  bank:=public.save_personal_article_v1('nl','bank','zn',
    '[{"definition":"Zitmeubel"},{"definition":"Instelling"}]',NULL,'{"article":"de"}');
  other_word:=public.create_user_dictionary_entry(learner,NULL,'{"languageCode":"nl","headword":"straat","definition":"Straat"}');
  SELECT id,dictionary_id INTO STRICT article,dictionary FROM private.article_members_v1 WHERE singleton_entry_id=bank[1];
  SELECT id INTO STRICT exclude_id FROM private.article_members_v1 WHERE singleton_entry_id=other_word;
  INSERT INTO public.user_word_lists(user_id,language_code,name)
    VALUES(learner,'nl','Selection fixture') RETURNING id INTO list;
  PERFORM public.add_entry_to_user_list(learner,list,bank[1]);
  PERFORM public.add_entry_to_user_list(learner,list,other_word);
  material:=jsonb_build_object('kind','collection','collectionType','user','id',list);
  INSERT INTO public.user_card_status(user_id,entry_id,card_type_id,fsrs_enabled,fsrs_stability,fsrs_reps,next_review_at)
    VALUES(learner,bank[1],modes[1],true,25,4,now()+interval '10 days');
  SELECT to_jsonb(s) INTO memory FROM public.user_card_status s WHERE user_id=learner AND entry_id=bank[1];
  preview:=public.prepare_words_known_as_principal_v1(learner,ARRAY[exclude_id],'','nl',NULL,'{}',material,true,'browse','mark',modes);
  ASSERT preview @> '{"status":"preview","articleCount":1,"meaningCount":1,"knownBefore":0,"knownAfter":1,"changedMeaningCount":1,"changedDirectionCount":1}',preview;
  operation:=(preview->>'planId')::uuid;
  -- A different learner's preview retires only an expired batch, never
  -- a pending plan, and cannot read the original account's receipt.
  INSERT INTO private.words_known_plans(user_id,groups,query,language,filters,select_all,category,
    action,directions,members,state_digest,expires_at)
  SELECT other,'{}','expired','nl','{}',true,'browse','mark',modes,'[]','',now()-interval '1 hour'
    FROM generate_series(1,101);
  PERFORM public.prepare_words_known_as_principal_v1(learner,ARRAY[article],'','nl',NULL,'{}',material,false,'browse','mark',modes);
  ASSERT (SELECT count(*) FROM private.words_known_plans WHERE user_id=other)=1;
  PERFORM public.prepare_words_known_as_principal_v1(other,'{}','','nl',ARRAY[]::uuid[],'{}',NULL,true,'browse','mark',modes);
  ASSERT NOT EXISTS(SELECT FROM private.words_known_plans WHERE user_id=other AND expires_at<now());
  ASSERT public.read_words_known_as_principal_v1(learner,operation)->>'status'='pending';
  ASSERT public.read_words_known_as_principal_v1(other,operation)->>'status'='unknown';
  BEGIN
    PERFORM public.confirm_words_known_as_principal_v1(other,operation);
    RAISE EXCEPTION 'cross-account confirm';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  outdated:=(public.prepare_words_known_as_principal_v1(learner,ARRAY[article],'','nl',NULL,'{}',material,false,'browse','mark',modes)->>'planId')::uuid;
  receipt:=public.confirm_words_known_as_principal_v1(learner,operation);
  ASSERT receipt->>'status'='committed';
  ASSERT public.confirm_words_known_as_principal_v1(learner,operation)=receipt;
  ASSERT public.read_words_known_as_principal_v1(learner,operation)=receipt;
  ASSERT (SELECT count(*) FROM public.user_card_known_marks WHERE user_id=learner)=1;
  ASSERT (SELECT count(*) FROM public.user_card_action_events WHERE user_id=learner AND action='bulk-mark-known')=1;
  ASSERT EXISTS(SELECT FROM public.user_card_known_marks WHERE user_id=learner AND entry_id=bank[1] AND card_type_id=modes[2]);
  ASSERT (SELECT to_jsonb(s) FROM public.user_card_status s WHERE user_id=learner AND entry_id=bank[1] AND card_type_id=modes[1])=memory;
  ASSERT NOT EXISTS(SELECT FROM public.user_card_status WHERE user_id=learner AND entry_id IN (bank[2],other_word));
  BEGIN
    PERFORM public.confirm_words_known_as_principal_v1(learner,outdated);
    RAISE EXCEPTION 'stale preview accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  receipt:=public.undo_words_known_as_principal_v1(learner,operation);
  ASSERT receipt @> '{"status":"undone","changedDirectionCount":1,"knownAfter":0}',receipt;
  ASSERT public.undo_words_known_as_principal_v1(learner,operation)=receipt;
  ASSERT public.confirm_words_known_as_principal_v1(learner,operation)=receipt;
  ASSERT NOT EXISTS(SELECT FROM public.user_card_known_marks WHERE user_id=learner AND cleared_at IS NULL);
  ASSERT NOT EXISTS(SELECT FROM public.user_card_status WHERE user_id=learner AND card_type_id=modes[2] AND (fsrs_enabled OR next_review_at IS NOT NULL));

  -- Both senses now belong to the same selection. One direction is learned.
  preview:=public.prepare_words_known_as_principal_v1(learner,ARRAY[article],'','nl',ARRAY[dictionary],'{}',NULL,false,'browse','mark',ARRAY[modes[1]]);
  ASSERT preview @> '{"articleCount":1,"meaningCount":2,"knownInDirection":1,"changedDirectionCount":1,"knownAfter":0}',preview;
  operation:=(preview->>'planId')::uuid;
  PERFORM public.confirm_words_known_as_principal_v1(learner,operation);
  ASSERT NOT EXISTS(SELECT FROM public.user_card_status WHERE user_id=learner AND entry_id=bank[2] AND card_type_id=modes[2]);
  preview:=public.prepare_words_known_as_principal_v1(learner,ARRAY[article],'','nl',ARRAY[dictionary],'{}',NULL,false,'browse','remove',modes);
  ASSERT preview @> '{"changedDirectionCount":1,"knownAfter":0}',preview;
  outdated:=(preview->>'planId')::uuid;
  PERFORM public.confirm_words_known_as_principal_v1(learner,outdated);
  -- Replacing the same direction invalidates both prior Undo receipts.
  preview:=public.prepare_words_known_as_principal_v1(learner,ARRAY[article],'','nl',ARRAY[dictionary],'{}',NULL,false,'browse','mark',ARRAY[modes[1]]);
  PERFORM public.confirm_words_known_as_principal_v1(learner,(preview->>'planId')::uuid);
  SELECT id INTO STRICT mark_id FROM public.user_card_known_marks WHERE user_id=learner AND cleared_at IS NULL;
  ASSERT public.undo_words_known_as_principal_v1(learner,operation) @> '{"changedDirectionCount":0,"protectedDirectionCount":1}';
  ASSERT public.undo_words_known_as_principal_v1(learner,outdated) @> '{"changedDirectionCount":0,"protectedDirectionCount":1}';
  ASSERT EXISTS(SELECT FROM public.user_card_known_marks WHERE id=mark_id AND cleared_at IS NULL);

  -- Excluded neighbors, hidden and frozen rows must be completely untouched.
  INSERT INTO public.user_card_status(user_id,entry_id,card_type_id,hidden,frozen_until)
    VALUES(learner,other_word,modes[1],true,NULL),(learner,other_word,modes[2],false,now()+interval '1 day');
  preview:=public.prepare_words_known_as_principal_v1(learner,ARRAY[exclude_id],'','nl',NULL,'{}',material,false,'browse','mark',modes);
  ASSERT preview @> '{"changedMeaningCount":0,"protectedDirectionCount":2}',preview;
  PERFORM public.confirm_words_known_as_principal_v1(learner,(preview->>'planId')::uuid);
  ASSERT NOT EXISTS(SELECT FROM public.user_card_known_marks WHERE user_id=learner AND entry_id=other_word);
  outdated:=(public.prepare_words_known_as_principal_v1(learner,'{}','','nl',NULL,'{}',material,true,'browse','mark',modes)->>'planId')::uuid;
  PERFORM public.add_entry_to_user_list(learner,list,bank[2]);
  BEGIN
    PERFORM public.confirm_words_known_as_principal_v1(learner,outdated);
    RAISE EXCEPTION 'changed membership accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;

  -- A historical paired mark may be removed in just one direction. The
  -- other direction stays marked; clearing learned memory still leaves Known.
  INSERT INTO public.user_card_action_events(user_id,entry_id,card_type_id,action,action_payload_hash)
    VALUES(learner,bank[1],modes[1],'mark-known','fixture') RETURNING id INTO historic;
  INSERT INTO public.user_card_known_marks(user_id,entry_id,card_type_id,mark_event_id,mark_scope)
    VALUES(learner,bank[1],modes[1],historic,'meaning');
  ASSERT (SELECT count(*) FROM public.user_card_known_marks WHERE mark_event_id=historic AND cleared_at IS NULL)=2;
  preview:=public.prepare_words_known_as_principal_v1(learner,ARRAY[article],'','nl',NULL,'{}',material,false,'browse','remove',ARRAY[modes[1]]);
  ASSERT preview @> '{"knownBefore":1,"knownAfter":1,"changedDirectionCount":2}',preview;
  operation:=(preview->>'planId')::uuid;
  PERFORM public.confirm_words_known_as_principal_v1(learner,operation);
  ASSERT (SELECT array_agg(card_type_id) FROM public.user_card_known_marks WHERE mark_event_id=historic AND cleared_at IS NULL)=ARRAY[modes[2]];
  ASSERT public.undo_words_known_as_principal_v1(learner,operation) @> '{"knownAfter":1,"changedDirectionCount":2}';
  ASSERT NOT EXISTS(SELECT FROM private.daily_exercise_usage WHERE user_id=learner);
END;
$test$;

DO $links$
DECLARE
  learner uuid:=gen_random_uuid();
  origin uuid;
  target uuid;
  list uuid;
  material jsonb;
  modes text[]:=ARRAY['word-to-definition','definition-to-word'];
  preview jsonb;
  op uuid;
  session_id_test uuid;
  before_member jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(learner,learner||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
  origin:=public.create_user_dictionary_entry(learner,NULL,'{"languageCode":"nl","headword":"origineel","definition":"Oorspronkelijk"}');
  target:=public.create_user_dictionary_entry(learner,NULL,'{"languageCode":"nl","headword":"nieuw","definition":"Niet oud"}');
  INSERT INTO public.user_word_lists(user_id,language_code,name)
    VALUES(learner,'nl','Alias fixture') RETURNING id INTO list;
  PERFORM public.add_entry_to_user_list(learner,list,origin);
  PERFORM public.add_entry_to_user_list(learner,list,target);
  material:=jsonb_build_object('kind','collection','collectionType','user','id',list);
  INSERT INTO private.training_links(user_id,source_entry_id,target_entry_id,run_id,use_in_collections)
    VALUES(learner,origin,target,gen_random_uuid(),true);
  preview:=public.prepare_words_known_as_principal_v1(learner,'{}','','nl',NULL,'{}',material,true,'browse','mark',modes);
  ASSERT preview @> '{"articleCount":2,"meaningCount":1,"changedDirectionCount":2,"knownAfter":1}',preview;
  op:=(preview->>'planId')::uuid;
  BEGIN
    DELETE FROM private.training_links WHERE user_id=learner;
    PERFORM public.confirm_words_known_as_principal_v1(learner,op);
    RAISE EXCEPTION 'changed alias accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    UPDATE public.word_entries SET archived_at=now() WHERE id=target;
    PERFORM public.confirm_words_known_as_principal_v1(learner,op);
    RAISE EXCEPTION 'revoked alias accepted';
  EXCEPTION WHEN serialization_failure OR insufficient_privilege THEN NULL; END;
  PERFORM public.confirm_words_known_as_principal_v1(learner,op);
  ASSERT (SELECT count(*) FROM public.user_card_known_marks WHERE user_id=learner AND entry_id=target AND cleared_at IS NULL)=2;
  ASSERT NOT EXISTS(SELECT FROM public.user_card_status WHERE user_id=learner AND entry_id=origin);
  ASSERT public.undo_words_known_as_principal_v1(learner,op) @> '{"changedDirectionCount":2,"knownAfter":0}';
  DELETE FROM private.training_links WHERE user_id=learner;
  preview:=public.prepare_words_known_as_principal_v1(learner,'{}','','nl',NULL,'{}',material,true,'browse','mark',modes);
  op:=(preview->>'planId')::uuid;
  session_id_test:=(public.start_training_session(learner,ARRAY[modes[1]],list,'user','new','{}','5',
    gen_random_uuid(),1,public.read_training_start_generation(learner))->>'sessionId')::uuid;
  SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) INTO before_member FROM public.training_session_members m WHERE session_id=session_id_test;
  ASSERT jsonb_array_length(before_member)>0,'expected a real session';
  BEGIN
    PERFORM public.confirm_words_known_as_principal_v1(learner,op);
    RAISE EXCEPTION 'stale session accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  preview:=public.prepare_words_known_as_principal_v1(learner,'{}','','nl',NULL,'{}',material,true,'browse','mark',modes);
  ASSERT (preview->>'protectedDirectionCount')::int=jsonb_array_length(before_member),preview;
  PERFORM public.confirm_words_known_as_principal_v1(learner,(preview->>'planId')::uuid);
  ASSERT (SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) FROM public.training_session_members m WHERE session_id=session_id_test)=before_member;
  ASSERT NOT EXISTS (SELECT FROM public.training_session_members m JOIN public.user_card_known_marks k
    ON k.user_id=learner AND k.entry_id=m.entry_id AND k.card_type_id=m.card_type_id AND k.cleared_at IS NULL
    WHERE m.session_id=session_id_test);
END;
$links$;

-- The collection projection includes exactly one of two senses in one article.
DO $filter$
DECLARE
  learner uuid:=gen_random_uuid();
  bank uuid[];
  list uuid;
  material jsonb;
  modes text[]:=ARRAY['word-to-definition','definition-to-word'];
  preview jsonb;
  op uuid;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(learner,learner||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
  bank:=public.save_personal_article_v1('nl','bank','zn',
    '[{"definition":"Zitmeubel"},{"definition":"Instelling"}]',NULL,'{"article":"de"}');
  INSERT INTO public.user_word_lists(user_id,language_code,name)
    VALUES(learner,'nl','Projection fixture') RETURNING id INTO list;
  PERFORM public.add_entry_to_user_list(learner,list,bank[1]);
  PERFORM public.add_entry_to_user_list(learner,list,bank[2]);
  material:=jsonb_build_object('kind','collection','collectionType','user','id',list,'progress','remaining','contains','zit');
  preview:=public.prepare_words_known_as_principal_v1(learner,'{}','','nl',NULL,'{}',material,true,'browse','mark',modes);
  ASSERT preview @> '{"articleCount":1,"meaningCount":1,"changedDirectionCount":2,"knownAfter":1}',preview;
  op:=(preview->>'planId')::uuid;
  PERFORM public.confirm_words_known_as_principal_v1(learner,op);
  ASSERT NOT EXISTS(SELECT FROM public.user_card_status WHERE user_id=learner AND entry_id=bank[2]);
  preview:=public.prepare_words_known_as_principal_v1(learner,'{}','','nl',NULL,'{}',material,true,'browse','mark',modes);
  ASSERT preview @> '{"articleCount":0,"meaningCount":0,"changedDirectionCount":0}',preview;
  preview:=public.prepare_words_known_as_principal_v1(learner,'{}','','nl',NULL,'{}',material || '{"progress":"known"}',true,'browse','remove',modes);
  ASSERT preview @> '{"articleCount":1,"meaningCount":1,"knownBefore":1,"knownAfter":0}',preview;
  ASSERT public.undo_words_known_as_principal_v1(learner,op) @> '{"changedDirectionCount":2,"knownAfter":0}';
  IF private.dictionary_search_index_ready_v1() THEN
    preview:=public.prepare_words_known_as_principal_v1(learner,'{}','bank','nl',NULL,'{"parts":["noun"],"article":"de"}',material,true,'headwords','mark',modes);
    ASSERT preview @> '{"articleCount":1,"meaningCount":1,"changedDirectionCount":2}',preview;
  END IF;
END;
$filter$;

-- No synthetic scheduler rows. Marking both hides the card, Undo/Remove
-- must restore its original eligibility, and direct-only leaves recall new.
DO $queue$
DECLARE
  learner uuid:=gen_random_uuid();
  word uuid;
  list uuid;
  material jsonb;
  modes text[]:=ARRAY['word-to-definition','definition-to-word'];
  preview jsonb;
  op uuid;
  previous uuid;
  revision text;
  progression jsonb;
  active_run uuid;
  sibling jsonb;
  access_id uuid;
  editorial uuid;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(learner,learner||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',learner::text,true);
  word:=public.create_user_dictionary_entry(learner,NULL,'{"languageCode":"nl","headword":"origineel","definition":"Oorspronkelijk"}');
  INSERT INTO public.user_word_lists(user_id,language_code,name)
    VALUES(learner,'nl','New card') RETURNING id INTO list;
  PERFORM public.add_entry_to_user_list(learner,list,word);
  material:=jsonb_build_object('kind','collection','collectionType','user','id',list);
  ASSERT (SELECT array_agg(card_type_id) FROM private.training_scheduler_candidates_v2(
    learner,modes,list,'user','both','auto','{}','{}','{}',false,false) WHERE queue_source='new')=ARRAY[modes[1]];
  preview:=public.prepare_words_known_as_principal_v1(learner,'{}','','nl',NULL,'{}',material,true,'browse','mark',modes);
  op:=(preview->>'planId')::uuid;
  PERFORM public.confirm_words_known_as_principal_v1(learner,op);
  ASSERT NOT EXISTS(SELECT FROM private.training_scheduler_candidates_v2(
    learner,modes,list,'user','both','auto','{}','{}','{}',false,false));
  PERFORM public.undo_words_known_as_principal_v1(learner,op);
  ASSERT NOT EXISTS(SELECT FROM public.user_card_status WHERE user_id=learner);
  ASSERT (SELECT array_agg(card_type_id) FROM private.training_recipe_eligible_cards_v1(
    learner,modes,list,'user','new','auto','{}','{}','{}',false,false) WHERE intrinsic_source='new')=ARRAY[modes[1]];
  ASSERT (SELECT array_agg(card_type_id) FROM private.training_scheduler_candidates_v2(
    learner,modes,list,'user','new','auto','{}','{}','{}',false,false) WHERE queue_source='new')=ARRAY[modes[1]];

  FOR i IN 1..2 LOOP
    preview:=public.prepare_words_known_as_principal_v1(learner,'{}','','nl',NULL,'{}',material,true,'browse','mark',ARRAY[modes[1]]);
    PERFORM public.confirm_words_known_as_principal_v1(learner,(preview->>'planId')::uuid);
    ASSERT (SELECT array_agg(card_type_id) FROM private.training_recipe_eligible_cards_v1(
      learner,ARRAY[modes[2]],list,'user','both','auto','{}','{}','{}',false,false) WHERE intrinsic_source='new')=ARRAY[modes[2]];
    ASSERT (SELECT array_agg(card_type_id) FROM private.training_scheduler_candidates_v2(
      learner,modes,list,'user','both','auto','{}','{}','{}',false,false) WHERE queue_source='new')=ARRAY[modes[2]];
    ASSERT NOT EXISTS(SELECT FROM public.user_card_status WHERE user_id=learner);
    -- Start a real recall session in a subtransaction. Undo the recognition
    -- mark afterwards without rolling back the learner's subsequent work.
    BEGIN
      active_run:=(public.start_training_session(learner,modes,list,'user','new','{}','5',
        gen_random_uuid(),1,public.read_training_start_generation(learner))->>'sessionId')::uuid;
      ASSERT EXISTS(SELECT FROM public.training_session_members m WHERE m.session_id=active_run
        AND m.entry_id=word AND m.card_type_id=modes[2] AND m.queue_source='new');
      ASSERT public.perform_platform_v2_card_action_as_principal(learner,'start-learning',word,modes[2],
        'untracked',NULL,NULL,NULL,gen_random_uuid(),NULL,'first_party',NULL,active_run)->>'status'='accepted';
      SELECT to_jsonb(s) INTO STRICT sibling FROM public.user_card_status s
        WHERE user_id=learner AND entry_id=word AND card_type_id=modes[2] AND fsrs_enabled;
      ASSERT public.undo_words_known_as_principal_v1(learner,(preview->>'planId')::uuid) @> '{"changedDirectionCount":1}';
      ASSERT (SELECT to_jsonb(s) FROM public.user_card_status s
        WHERE user_id=learner AND entry_id=word AND card_type_id=modes[2])=sibling;
      ASSERT (SELECT array_agg(card_type_id) FROM private.training_scheduler_candidates_v2(
        learner,modes,list,'user','new','auto','{}','{}','{}',false,false) WHERE queue_source='new')=ARRAY[modes[1]];
      RAISE SQLSTATE 'Z0001';
    EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
    preview:=public.prepare_words_known_as_principal_v1(learner,'{}','','nl',NULL,'{}',material,true,'browse','remove',modes);
    op:=(preview->>'planId')::uuid;
    PERFORM public.confirm_words_known_as_principal_v1(learner,op);
    IF i=1 THEN previous:=op; END IF;
    ASSERT (SELECT array_agg(card_type_id) FROM private.training_scheduler_candidates_v2(
      learner,modes,list,'user','both','auto','{}','{}','{}',false,false) WHERE queue_source='new')=ARRAY[modes[1]];
  END LOOP;
  -- Same empty state as after the first Remove, but a later decision wins.
  ASSERT public.undo_words_known_as_principal_v1(learner,previous) @> '{"changedDirectionCount":0,"protectedDirectionCount":1}';
  ASSERT public.undo_words_known_as_principal_v1(learner,op) @> '{"changedDirectionCount":1}';

  -- The ordinary Library progress action still explicitly enrolls both cards.
  progression:=public.get_meaning_learning_progress_v1(word);
  ASSERT EXISTS(SELECT FROM jsonb_array_elements(progression->'directions') d
    WHERE d->>'cardTypeId'=modes[1] AND d->>'stateRevision'='untracked' AND d->>'knownMarkId' IS NOT NULL);
  revision:=progression->>'revision';
  ASSERT public.resume_meaning_learning_as_principal_v1(learner,word,revision,gen_random_uuid())->>'status'='accepted';
  ASSERT NOT EXISTS(SELECT FROM public.user_card_known_marks WHERE user_id=learner AND cleared_at IS NULL);
  ASSERT (SELECT count(*) FROM public.user_card_status WHERE user_id=learner AND fsrs_enabled)=2;

  -- A dictionary may remain readable after the catalog stops granting this list.
  INSERT INTO public.word_lists(language_code,primary_language_code,slug,name)
    VALUES('nl','nl',gen_random_uuid()::text,'Scoped catalog') RETURNING id INTO editorial;
  INSERT INTO public.word_list_items(list_id,word_id) VALUES(editorial,word);
  material:=jsonb_build_object('kind','collection','collectionType','curated','id',editorial);
  preview:=public.prepare_words_known_as_principal_v1(learner,'{}','','nl',NULL,'{}',material,true,'browse','mark',modes);
  op:=(preview->>'planId')::uuid;
  ASSERT preview @> '{"meaningCount":1,"changedDirectionCount":2}',preview;
  INSERT INTO public.dictionary_access_groups(key,name) VALUES(gen_random_uuid()::text,'Private fixture') RETURNING id INTO access_id;
  INSERT INTO private.curated_collection_catalog_groups(collection_id,group_id) VALUES(editorial,access_id);
  ASSERT NOT private.curated_collection_in_catalog_v1(learner,editorial);
  ASSERT private.entry_access_v1(learner,word,'train');
  BEGIN
    PERFORM public.prepare_words_known_as_principal_v1(learner,'{}','','nl',NULL,'{}',material,true,'browse','mark',modes);
    RAISE EXCEPTION 'invisible list previewed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.confirm_words_known_as_principal_v1(learner,op);
    RAISE EXCEPTION 'revoked list confirmed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT NOT EXISTS(SELECT FROM public.user_card_known_marks WHERE user_id=learner AND cleared_at IS NULL);
END;
$queue$;
ROLLBACK;
