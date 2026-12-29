-- Disposable local database after search_multisource.sql and training_smoke.sql.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.jwt.claim.role='service_role';
DO $test$
DECLARE
  learner uuid:=gen_random_uuid();
  other_user uuid:=gen_random_uuid();
  collection uuid;
  overlap uuid;
  library jsonb;
  other_token text:=repeat('c',64);
  topic text:='nl-test-lexicon-all';
  token text:=repeat('a',64);
  detail jsonb;
  answer_id uuid;
  media_card uuid;
  media_entry uuid;
  media jsonb;
  receipt jsonb;
BEGIN
  INSERT INTO auth.users(id) VALUES(learner),(other_user);
  ASSERT NOT has_function_privilege('anon','public.guest_trial(text,text,integer,uuid,integer)','execute');
  ASSERT NOT has_function_privilege('authenticated','public.resolve_trial_collection(text,text,uuid,boolean)','execute');
  ASSERT has_function_privilege('service_role','public.guest_library(text,text)','execute');
  ASSERT NOT has_function_privilege('anon','public.guest_library(text,text)','execute');
  ASSERT NOT has_function_privilege('authenticated','public.guest_library(text,text)','execute');
  ASSERT has_function_privilege('service_role','public.guest_collection_media(text,text,uuid,text)','execute');
  ASSERT NOT has_function_privilege('anon','public.guest_collection_media(text,text,uuid,text)','execute');
  ASSERT NOT has_function_privilege('authenticated','public.guest_collection_media(text,text,uuid,text)','execute');
  ASSERT NOT has_function_privilege('authenticator','public.guest_collection_media(text,text,uuid,text)','execute');
  ASSERT has_function_privilege('service_role','public.guest_meter_trial(text,uuid)','execute');
  ASSERT NOT has_function_privilege('anon','public.guest_meter_trial(text,uuid)','execute');
  ASSERT NOT has_function_privilege('authenticated','public.guest_meter_trial(text,uuid)','execute');
  SELECT id INTO STRICT collection FROM public.word_lists WHERE slug=topic;
  INSERT INTO private.guest_collections VALUES(topic,collection,'A1',10);
  INSERT INTO private.guest_cards(collection_id,position,entry_id,word,definition)
    SELECT collection,i.rank,e.id,e.headword,'approved sample' FROM public.word_list_items i
      JOIN public.word_entries e ON i.word_id=e.id WHERE i.list_id=collection AND i.rank<=7;
  UPDATE private.access_policy SET commercial_enabled=true,guests_enabled=false,daily_limit=6;
  ASSERT public.guest_trial(topic,token,NULL,NULL,NULL)->>'error'='login_required';
  UPDATE private.access_policy SET guests_enabled=true;
  ASSERT public.guest_trial('other',token,NULL,NULL,NULL)->>'error'='not_found';
  ASSERT public.guest_library(NULL,token)->>'error'='login_required';
  ASSERT NOT EXISTS (SELECT FROM private.guest_sessions WHERE digest=token);
  SELECT id,entry_id INTO STRICT media_card,media_entry FROM private.guest_cards
    WHERE collection_id=collection AND position=1;
  ASSERT public.guest_collection_media(topic,token,media_card,NULL) IS NULL;
  PERFORM public.guest_trial(topic,token,NULL,NULL,NULL);
  media:=public.guest_collection_media(topic,token,media_card,NULL);
  ASSERT media IS NOT NULL AND media @>
    jsonb_build_object('entryId',media_entry,'dictionarySlug','nl-test-lexicon','headword','bank','language','nl');
  ASSERT coalesce(media->>'sourceEntryKey','')<>'';
  ASSERT media - ARRAY['entryId','dictionarySlug','sourceEntryKey','headword','language','contentVersion']='{}'::jsonb;
  ASSERT public.guest_collection_media(topic,token,media_entry,NULL) IS NULL;
  ASSERT public.guest_collection_media('other',token,media_card,NULL) IS NULL;
  ASSERT public.guest_collection_media(topic,other_token,media_card,NULL) IS NULL;
  ASSERT public.guest_collection_media(topic,token,media_card,'ru') IS NULL;

  -- Candidate cache rows must be ready and belong to this card and language.
  -- The server independently checks freshness against the current source.
  INSERT INTO public.word_entry_translations
    (word_entry_id,target_lang,provider,status,overlay,source_content_revision,translation_policy_version,note)
  VALUES
    (media_entry,'ru','openai','ready','{"headword":"скамья"}','test-source','test-policy','internal note'),
    (media_entry,'ru','deepl','ready','{"headword":"old"}',NULL,NULL,NULL),
    (media_entry,'ru','gemini','pending','{"headword":"pending"}','test-source','test-policy',NULL),
    (media_entry,'nl','openai','ready','{"headword":"bank"}','test-source','test-policy',NULL),
    (media_entry,'fr','openai','failed',NULL,'test-source','test-policy',NULL)
  ON CONFLICT (word_entry_id,target_lang,provider) DO UPDATE SET
    status=excluded.status,overlay=excluded.overlay,source_content_revision=excluded.source_content_revision,
    translation_policy_version=excluded.translation_policy_version,note=excluded.note;
  media:=public.guest_collection_media(topic,token,media_card,'ru');
  ASSERT jsonb_array_length(media->'candidates')=1 AND media->'candidates' @>
    '[{"provider":"openai","overlay":{"headword":"скамья"},"sourceContentRevision":"test-source","policyVersion":"test-policy"}]';
  ASSERT NOT ((media#>'{candidates,0}') ?| ARRAY['note','error_message']);
  ASSERT media->'approved'='{"word":"bank","definition":"approved sample","example":null}'::jsonb;
  ASSERT public.guest_collection_media(topic,token,media_card,'nl') IS NULL;
  ASSERT public.guest_collection_media(topic,token,media_card,'fr') IS NULL;
  ASSERT public.guest_collection_media(topic,token,media_card,'es') IS NULL;

  ASSERT public.guest_library('other',token)->>'error'='not_found';
  INSERT INTO private.guest_collection_aliases VALUES('old-name',collection);
  ASSERT public.guest_collection_media('old-name',token,media_card,'ru')=media;
  UPDATE public.word_lists SET slug='renamed-list' WHERE id=collection;
  INSERT INTO public.user_word_lists(id,user_id,name) VALUES(collection,learner,'private');
  ASSERT public.guest_collection_media(topic,token,media_card,'ru') IS NULL;
  ASSERT public.guest_trial(topic,token,NULL,NULL,NULL)->>'error'='not_found';
  ASSERT public.guest_library(topic,token)->>'error'='not_found';
  ASSERT public.guest_library(NULL,token)='{"collections":[],"words":[]}'::jsonb;
  DELETE FROM public.user_word_lists WHERE id=collection;
  UPDATE public.dictionaries SET publication_state='restricted' WHERE slug='nl-test-lexicon';
  ASSERT public.guest_collection_media('old-name',token,media_card,NULL) IS NULL;
  ASSERT public.guest_trial(topic,token,NULL,NULL,NULL)->>'error'='not_found';
  ASSERT public.guest_library(topic,token)->>'error'='not_found';
  ASSERT public.guest_library(NULL,token)='{"collections":[],"words":[]}'::jsonb;
  UPDATE public.dictionaries SET publication_state='general' WHERE slug='nl-test-lexicon';
  UPDATE public.dictionaries SET minimum_subscription_tier='premium' WHERE slug='nl-test-lexicon';
  ASSERT public.guest_trial(topic,token,NULL,NULL,NULL)->>'error'='not_found';
  ASSERT public.guest_library(topic,token)->>'error'='not_found';
  ASSERT public.guest_library(NULL,token)='{"collections":[],"words":[]}'::jsonb;
  UPDATE public.dictionaries SET minimum_subscription_tier='admin' WHERE slug='nl-test-lexicon';
  ASSERT public.guest_trial(topic,token,NULL,NULL,NULL)->>'error'='not_found';
  ASSERT public.guest_library(topic,token)->>'error'='not_found';
  ASSERT public.guest_library(NULL,token)='{"collections":[],"words":[]}'::jsonb;
  UPDATE public.dictionaries SET minimum_subscription_tier='free' WHERE slug='nl-test-lexicon';
  detail:=public.guest_trial('old-name',token,NULL,NULL,NULL);
  ASSERT detail->>'slug'=topic,detail::text;
  ASSERT detail @> '{"count":7,"started":0,"startedToday":0,"gamesAvailable":true}';
  library:=public.guest_library('old-name',token);
  ASSERT library=public.guest_library(topic,token);
  ASSERT library->'collections'=jsonb_build_array(jsonb_build_object(
    'slug',topic,'title',detail->>'title','language','nl','level','A1',
    'count',7,'started',0,'gamesAvailable',true)),library;
  ASSERT public.guest_library(NULL,token)=jsonb_set(library,'{words}','[]');
  ASSERT jsonb_array_length(library->'words')=7;
  ASSERT library#>'{words,0}'='{"word":"bank","definition":"approved sample","example":null,"started":false}'::jsonb;
  ASSERT library#>>'{words,6,word}'='lopen';
  ASSERT NOT EXISTS (SELECT FROM jsonb_array_elements(library->'words') AS item
    WHERE item - ARRAY['word','definition','example','started'] <> '{}'::jsonb);
  FOR n IN 1..6 LOOP
    answer_id:=(detail#>>'{card,id}')::uuid;
    ASSERT answer_id IS NOT NULL,detail::text;
    ASSERT (public.guest_trial('old-name',token,NULL,NULL,NULL)->>'completed')::integer=n-1;
    ASSERT NOT ((detail->'card') ?| ARRAY['raw','entry_id','dictionary_id']);
    ASSERT public.guest_trial(topic,token,n,gen_random_uuid(),3)->>'error'='stale_step';
    detail:=public.guest_trial(topic,token,n,answer_id,CASE WHEN n<=5 THEN 0 ELSE 3 END);
    ASSERT (detail->>'completed')::integer=n,detail::text;
    ASSERT (detail->>'started')::integer=n AND (detail->>'startedToday')::integer=n;
    ASSERT public.guest_trial(topic,token,n,answer_id,3)->>'error'='stale_step';
  END LOOP;
  ASSERT detail->'card'='null'::jsonb;
  ASSERT detail#>>'{allowance,remaining}'='0';
  -- The reading projection still works at the cap. A second publication
  -- shares one meaning, with independent positions and approved text.
  SELECT id INTO STRICT overlap FROM public.word_lists WHERE slug='nl-mixed-source-test';
  INSERT INTO private.guest_collections VALUES('other-topic',overlap,'A2',5);
  INSERT INTO private.guest_cards(collection_id,position,entry_id,word,definition,example)
    SELECT overlap,i.rank,e.id,e.headword,'second sample','example' FROM public.word_list_items i
      JOIN public.word_entries e ON i.word_id=e.id WHERE i.list_id=overlap AND i.rank IN (1,3);
  library:=public.guest_library('other-topic',token);
  ASSERT jsonb_array_length(library->'collections')=2;
  ASSERT library->'collections' @> '[{"slug":"other-topic","count":2,"started":1,"gamesAvailable":false},
                                    {"slug":"nl-test-lexicon-all","count":7,"started":6,"gamesAvailable":true}]';
  ASSERT library->'words'='[{"word":"huis","definition":"second sample","example":"example","started":true},
                            {"word":"sleutel","definition":"second sample","example":"example","started":false}]'::jsonb;
  ASSERT public.guest_trial('other-topic',token,NULL,NULL,NULL) @>
    '{"started":1,"startedToday":0,"completed":6,"gamesAvailable":false,"card":null,"allowance":{"remaining":0}}';
  ASSERT public.guest_game('other-topic',token,NULL,NULL,15)->>'error'='not_found';
  -- Suppress an ambiguous public route from both the index and direct reads.
  INSERT INTO private.guest_collection_aliases VALUES('other-topic',collection);
  ASSERT public.guest_library('other-topic',token)->>'error'='not_found';
  ASSERT jsonb_array_length(public.guest_library(NULL,token)->'collections')=1;
  DELETE FROM private.guest_collection_aliases WHERE slug='other-topic';

  -- Shared meanings carry over in either direction. The 04:00 UTC boundary
  -- resets the local session and global budget without repeating those words.
  receipt:=public.guest_trial('other-topic',other_token,NULL,NULL,NULL);
  ASSERT receipt->>'started'='0';
  receipt:=public.guest_trial('other-topic',other_token,1,(receipt#>>'{card,id}')::uuid,0);
  ASSERT receipt @> '{"started":1,"startedToday":1,"completed":1,"card":{"word":"sleutel"}}';
  ASSERT public.guest_trial(topic,other_token,NULL,NULL,NULL) @>
    '{"started":1,"startedToday":0,"completed":1,"allowance":{"used":1}}';
  UPDATE private.guest_reviews SET accepted_at=
    (private.training_study_day_date_v1(now(),'UTC')+time '03:59:59') AT TIME ZONE 'UTC'
    WHERE digest=other_token;
  ASSERT public.guest_trial('other-topic',other_token,NULL,NULL,NULL) @>
    '{"started":1,"startedToday":0,"completed":1,"card":{"word":"sleutel"},"allowance":{"used":0}}';
  ASSERT public.guest_trial(topic,token,NULL,NULL,NULL)=detail;
  UPDATE private.access_policy SET game_daily_limit=2;
  receipt:=public.guest_game(topic,token,NULL,NULL,15);
  ASSERT jsonb_array_length(receipt->'questions')=2,receipt;
  ASSERT receipt#>>'{allowance,remaining}'='2';
  FOR step_no IN 1..2 LOOP
    answer_id:=(receipt#>>'{questions,0,id}')::uuid;
    ASSERT public.guest_game(topic,token,step_no,answer_id,1)->>'completed'=step_no::text;
    ASSERT public.guest_game(topic,token,step_no,answer_id,1)->>'error'='stale_step';
    receipt:=public.guest_game(topic,token,NULL,NULL,15);
  END LOOP;
  ASSERT receipt#>>'{allowance,remaining}'='0' AND receipt->'questions'='null'::jsonb;
  ASSERT public.guest_game(topic,token,3,answer_id,1)->>'error'='stale_step';
  -- Both media reads preserve an exhausted training and game budget.
  ASSERT public.guest_collection_media(topic,token,media_card,'ru')=media;
  ASSERT public.guest_collection_media(topic,token,media_card,NULL) IS NOT NULL;
  ASSERT public.guest_game(topic,token,NULL,NULL,15)=receipt;
  ASSERT public.guest_trial(topic,token,NULL,NULL,NULL)=detail;

  -- Revocation is observed on the next read, even with a ready cache.
  DELETE FROM private.guest_cards WHERE id=media_card;
  ASSERT public.guest_collection_media(topic,token,media_card,'ru') IS NULL;
  ASSERT public.guest_collection_media(topic,token,media_card,NULL) IS NULL;
  INSERT INTO private.guest_cards(id,collection_id,position,entry_id,word,definition)
    VALUES(media_card,collection,1,media_entry,'bank','approved sample');
  UPDATE private.access_policy SET daily_limit=9;
  detail:=public.guest_trial(topic,token,NULL,NULL,NULL);
  ASSERT detail#>>'{allowance,remaining}'='3' AND detail#>>'{card,id}' IS NOT NULL;
  UPDATE private.access_policy SET guests_enabled=false;
  ASSERT public.guest_collection_media(topic,token,media_card,'ru') IS NULL;
  ASSERT public.guest_game(topic,token,NULL,NULL,15)->>'error'='login_required';
  ASSERT public.guest_library(NULL,token)->>'error'='login_required';
  ASSERT public.guest_library(topic,token)->>'error'='login_required';
  ASSERT public.guest_trial(topic,token,5,answer_id,3)->>'error'='login_required';
  ASSERT public.resolve_trial_collection(topic,token,learner,false)->>'completed'='6';
  ASSERT public.guest_meter_trial(token,learner)='{"metered":true}'::jsonb;
  ASSERT public.guest_meter_trial(token,learner)='{"metered":true}'::jsonb;
  ASSERT public.guest_meter_trial(token,other_user)='{"metered":false}'::jsonb;
  ASSERT public.resolve_trial_collection(topic,token,other_user,false) @> '{"completed":0,"gameCompleted":0}';
  ASSERT public.resolve_trial_collection(topic,token,learner,false) @> '{"completed":6,"gameCompleted":2}';
  ASSERT NOT EXISTS (SELECT FROM public.user_card_action_events WHERE user_id=learner);
  ASSERT private.claimed_guest_successor(learner,collection) IS NULL;
  ASSERT private.daily_exercise_allowance(learner) @> '{"used":6,"remaining":3}';
  ASSERT private.game_budget(learner) @> '{"used":2,"remaining":0}';
  receipt:=public.resolve_trial_collection(topic,token,learner,true);
  ASSERT receipt='{"saved":6,"skipped":0}'::jsonb,receipt::text;
  ASSERT receipt=public.resolve_trial_collection(topic,token,learner,true);
  ASSERT public.resolve_trial_collection(topic,token,other_user,true)->>'saved'='0';
  ASSERT (SELECT count(*) FROM public.user_card_action_events WHERE user_id=learner AND action='review-card')=1;
  ASSERT (SELECT count(*) FROM public.user_card_action_events WHERE user_id=learner AND action='start-learning')=6;
  ASSERT (SELECT entry_id FROM private.training_session_members_v1(learner,ARRAY['word-to-definition'],
    collection,'curated','new','{}','15',2,ARRAY[]::text[],ARRAY[]::uuid[]) WHERE session_ordinal=1)
    = (SELECT entry_id FROM private.guest_cards WHERE id=(detail#>>'{card,id}')::uuid);
  ASSERT (SELECT used FROM private.daily_exercise_usage WHERE user_id=learner)=6;
  ASSERT private.daily_exercise_allowance(learner)->>'remaining'='3';
  ASSERT private.daily_exercise_allowance(other_user)->>'remaining'='9';
  ASSERT private.game_budget(learner) @> '{"used":2,"remaining":0}';
  ASSERT private.game_budget(other_user)->>'remaining'='2';
  ASSERT NOT EXISTS(SELECT FROM private.guest_exercise_permits WHERE user_id=learner);
  UPDATE private.access_policy SET guests_enabled=true;
  ASSERT public.guest_collection_media(topic,token,media_card,NULL) IS NULL;
  ASSERT public.guest_library(topic,token)->>'error'='login_required';
  ASSERT public.guest_library(NULL,token)->>'error'='login_required';
  UPDATE private.guest_sessions SET expires_at=now()-interval '1 minute' WHERE digest=other_token;
  ASSERT public.guest_collection_media(topic,other_token,media_card,'ru') IS NULL;
  ASSERT public.guest_library(topic,other_token)->>'error'='login_required';
  -- A separate browser cannot grant a second bonus, or replace existing progress.
  token:=repeat('b',64);
  detail:=public.guest_trial(topic,token,NULL,NULL,NULL);
  answer_id:=(detail#>>'{card,id}')::uuid;
  PERFORM public.guest_trial(topic,token,1,answer_id,1);
  ASSERT public.resolve_trial_collection(topic,token,learner,true)->>'saved'='0';
  ASSERT (SELECT count(*) FROM public.user_card_action_events WHERE user_id=learner AND action='review-card')=1;
  ASSERT private.daily_exercise_allowance(learner) @> '{"used":7,"remaining":2}';
  ASSERT public.resolve_trial_collection(topic,token,other_user,true) @> '{"saved":0,"skipped":0}';
  token:=repeat('d',64);
  detail:=public.guest_trial(topic,token,NULL,NULL,NULL);
  answer_id:=(detail#>>'{card,id}')::uuid;
  PERFORM public.guest_trial(topic,token,1,answer_id,1);
  -- An intervening start on this account takes precedence over guest history.
  PERFORM public.perform_platform_v2_card_action_as_principal(other_user,'start-learning',
    (SELECT entry_id FROM private.guest_cards WHERE id=answer_id),'word-to-definition',
    'untracked',NULL,NULL,NULL,gen_random_uuid(),NULL,'first_party',NULL,NULL::uuid);
  ASSERT public.resolve_trial_collection(topic,token,other_user,true)='{"saved":0,"skipped":1}'::jsonb;
  ASSERT NOT EXISTS(SELECT FROM public.user_card_action_events WHERE user_id=other_user AND action='review-card');
  UPDATE private.guest_sessions SET expires_at=now()-interval '1 minute' WHERE digest=token;
  ASSERT public.resolve_trial_collection(topic,token,other_user,true)->>'saved'='0';
  ASSERT public.guest_trial(topic,token,NULL,NULL,NULL)->>'error'='login_required';
  EXECUTE (SELECT command FROM cron.job WHERE jobname='guest-trial-retention');
  ASSERT NOT EXISTS(SELECT FROM private.guest_reviews WHERE digest=token);
END $test$;
DO $translation$
DECLARE
  learner uuid:=gen_random_uuid();
  regular_default uuid:=gen_random_uuid();
  manual_english uuid:=gen_random_uuid();
  existing_account uuid:=gen_random_uuid();
  configured uuid:=gen_random_uuid();
  completed uuid:=gen_random_uuid();
  collection uuid;
  topic constant text:='en-test-core-all';
  token constant text:=repeat('1',64);
  other_token constant text:=repeat('2',64);
  manual_token constant text:=repeat('3',64);
  existing_token constant text:=repeat('4',64);
  configured_token constant text:=repeat('5',64);
  completed_token constant text:=repeat('6',64);
BEGIN
  ASSERT has_function_privilege('service_role','public.guest_adopt_translation(text,uuid,text,text)','execute');
  ASSERT NOT has_function_privilege('anon','public.guest_adopt_translation(text,uuid,text,text)','execute');
  ASSERT NOT has_function_privilege('authenticated','public.guest_adopt_translation(text,uuid,text,text)','execute');
  ASSERT NOT has_table_privilege('service_role','private.guest_translation_defaults','select');
  SELECT id INTO STRICT collection FROM public.word_lists WHERE slug=topic;
  INSERT INTO private.guest_collections VALUES(topic,collection,'A1',1);
  INSERT INTO private.guest_cards(collection_id,position,entry_id,word,definition)
    SELECT collection,i.rank,w.id,w.headword,'Approved English definition'
    FROM public.word_list_items i JOIN public.word_entries w ON w.id=i.word_id
    WHERE i.list_id=collection AND i.rank=1;

  UPDATE private.new_learner_defaults SET offer_language_choice=true;
  PERFORM public.guest_trial(topic,token,NULL,NULL,NULL);
  INSERT INTO auth.users(id,created_at) VALUES (learner,now()),(manual_english,now()),
    (existing_account,now()-interval '2 days'),(configured,now()),(completed,now());
  ASSERT EXISTS (SELECT FROM private.pending_learning_language_choices WHERE user_id=learner);
  ASSERT public.guest_adopt_translation(token,learner,topic,'ru')='{"adopted":false}'::jsonb;
  ASSERT public.guest_meter_trial(token,learner)='{"metered":true}'::jsonb;
  ASSERT public.guest_meter_trial(token,manual_english)='{"metered":false}'::jsonb;
  ASSERT public.guest_trial(topic,token,NULL,NULL,NULL)->>'error'='login_required';
  ASSERT public.guest_adopt_translation(token,manual_english,topic,'ru')='{"adopted":false}'::jsonb;
  ASSERT public.guest_adopt_translation(token,learner,'unpublished','ru')='{"adopted":false}'::jsonb;
  ASSERT public.guest_adopt_translation(token,learner,topic,'en-us')='{"adopted":false}'::jsonb;
  ASSERT public.guest_adopt_translation(token,learner,topic,'off')='{"adopted":false}'::jsonb;
  ASSERT public.guest_adopt_translation(token,learner,topic,'ru')='{"adopted":true}'::jsonb;
  ASSERT public.guest_adopt_translation(token,learner,topic,'fr')='{"adopted":false}'::jsonb;
  ASSERT EXISTS (SELECT FROM public.user_settings WHERE user_id=learner
    AND language_code='en' AND translation_lang='ru' AND material_preferences_revision=1
    AND material_preferences->'learningLanguages'='[{"code":"en","paused":false}]'::jsonb
    AND preferences @> '{"onboardingCompleted":true,"onboardingInitialLanguagesChosen":false}');
  ASSERT NOT EXISTS (SELECT FROM private.pending_learning_language_choices WHERE user_id=learner);
  ASSERT NOT EXISTS (SELECT FROM public.user_card_action_events WHERE user_id=learner);
  ASSERT COALESCE((private.daily_exercise_allowance(learner)->>'used')::integer,0)=0;
  ASSERT COALESCE((private.game_budget(learner)->>'used')::integer,0)=0;

  UPDATE private.new_learner_defaults SET offer_language_choice=false;
  PERFORM public.guest_trial(topic,other_token,NULL,NULL,NULL);
  INSERT INTO auth.users(id,created_at) VALUES(regular_default,now());
  ASSERT NOT EXISTS (SELECT FROM private.pending_learning_language_choices WHERE user_id=regular_default);
  ASSERT public.guest_meter_trial(other_token,regular_default)='{"metered":true}'::jsonb;
  ASSERT public.guest_adopt_translation(other_token,regular_default,topic,'fr')='{"adopted":true}'::jsonb;
  ASSERT EXISTS (SELECT FROM public.user_settings WHERE user_id=regular_default AND language_code='en'
    AND translation_lang='fr' AND preferences @> '{"onboardingCompleted":true}');

  UPDATE public.user_settings SET translation_lang='en' WHERE user_id=manual_english;
  UPDATE public.user_settings SET material_preferences_revision=1 WHERE user_id=configured;
  UPDATE public.user_settings SET preferences='{"onboardingCompleted":true}' WHERE user_id=completed;
  PERFORM public.guest_trial(topic,manual_token,NULL,NULL,NULL);
  PERFORM public.guest_trial(topic,existing_token,NULL,NULL,NULL);
  PERFORM public.guest_trial(topic,configured_token,NULL,NULL,NULL);
  PERFORM public.guest_trial(topic,completed_token,NULL,NULL,NULL);
  ASSERT public.guest_meter_trial(manual_token,manual_english)='{"metered":true}'::jsonb;
  ASSERT public.guest_meter_trial(existing_token,existing_account)='{"metered":true}'::jsonb;
  ASSERT public.guest_meter_trial(configured_token,configured)='{"metered":true}'::jsonb;
  ASSERT public.guest_meter_trial(completed_token,completed)='{"metered":true}'::jsonb;
  ASSERT public.guest_adopt_translation(manual_token,manual_english,topic,'ru')='{"adopted":false}'::jsonb;
  ASSERT public.guest_adopt_translation(existing_token,existing_account,topic,'ru')='{"adopted":false}'::jsonb;
  ASSERT public.guest_adopt_translation(configured_token,configured,topic,'ru')='{"adopted":false}'::jsonb;
  ASSERT public.guest_adopt_translation(completed_token,completed,topic,'ru')='{"adopted":false}'::jsonb;
  ASSERT NOT EXISTS (SELECT FROM public.user_settings
    WHERE user_id IN (manual_english,existing_account,configured,completed) AND translation_lang<>'en');
END $translation$;
ROLLBACK;

-- Saving the first five guest cards keeps the next eligible card first in the account plan.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.jwt.claim.role='service_role';
DO $body$
DECLARE
 topic text := 'nl-test-lexicon-all';
 collection uuid;
 chosen text;
 token text;
 learner uuid;
 detail jsonb;
 receipt jsonb;
 expected uuid;
 actual uuid;
BEGIN
 SELECT id INTO STRICT collection FROM public.word_lists WHERE slug=topic;
 INSERT INTO private.guest_collections VALUES(topic,collection,'A1',7);
 INSERT INTO private.guest_cards(collection_id,position,entry_id,word,definition)
    SELECT collection,i.rank,e.id,e.headword,'approved sample' FROM public.word_list_items i
      JOIN public.word_entries e ON i.word_id=e.id WHERE i.list_id=collection AND i.rank<=7;
 UPDATE private.access_policy SET commercial_enabled=true,guests_enabled=true,daily_limit=20;
 UPDATE private.new_learner_defaults SET offer_language_choice=true;
 FOREACH chosen IN ARRAY ARRAY['tr','ar','en','ja'] LOOP
  learner := gen_random_uuid();
  token := encode(sha256(convert_to(learner::text,'UTF8')),'hex');
  detail := public.guest_trial(topic,token,NULL,NULL,NULL);
  FOR i IN 1..5 LOOP
   detail := public.guest_trial(topic,token,i,(detail#>>'{card,id}')::uuid,0);
   ASSERT (detail->>'completed')::int=i;
  END LOOP;
  SELECT entry_id INTO STRICT expected FROM private.guest_cards WHERE collection_id=collection AND position=6 AND id=(detail#>>'{card,id}')::uuid;
  INSERT INTO auth.users(id,created_at) VALUES (learner,now());
  ASSERT public.guest_meter_trial_v2(token,learner,'Europe/Amsterdam')='{"metered":true}'::jsonb;
  ASSERT public.guest_adopt_translation(token,learner,topic,chosen)='{"adopted":true}'::jsonb;
  ASSERT EXISTS (SELECT FROM public.user_settings WHERE user_id=learner AND language_code='nl' AND translation_lang=chosen AND preferences @> '{"onboardingCompleted":true}');
  ASSERT NOT EXISTS (SELECT FROM private.pending_learning_language_choices WHERE user_id=learner);
  receipt := public.resolve_trial_collection_v2(topic,token,learner,true,'Europe/Amsterdam');
  ASSERT receipt='{"saved":5,"skipped":0}'::jsonb, receipt::text;
  ASSERT receipt=public.resolve_trial_collection_v2(topic,token,learner,true,'Europe/Amsterdam');
  ASSERT (SELECT count(*) FROM public.user_card_action_events WHERE user_id=learner AND action='start-learning')=5;
  ASSERT private.daily_exercise_allowance(learner) @> '{"used":5,"remaining":15}';
  ASSERT private.claimed_guest_successor(learner,collection)=expected;
  SELECT entry_id INTO STRICT actual FROM private.training_session_members_v1(learner,ARRAY['word-to-definition'],
    collection,'curated','new','{}','15',2,ARRAY[]::text[],ARRAY[]::uuid[]) WHERE session_ordinal=1;
  ASSERT actual=expected;
  RAISE NOTICE 'OK language=%, completed=5, imported_once=5, first_plan_card=6, remaining=15',chosen;
 END LOOP;
END $body$;
ROLLBACK;
