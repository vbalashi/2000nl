-- Disposable database after the public bootstrap (DB466 or later).
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL statement_timeout='5s';
SET LOCAL lock_timeout='1s';

DO $test$
DECLARE
  dictionary uuid;
  restricted_dictionary uuid;
  current_topic uuid;
  learner uuid:=gen_random_uuid();
  slug text;
  topic_index integer;
  words_per_topic integer;
  expected_count integer;
  existing_session constant text:=repeat('1',64);
  fresh_session constant text:=repeat('2',64);
  expired_session constant text:=repeat('3',64);
  metered_session constant text:=repeat('4',64);
  missing_session constant text:=repeat('5',64);
  no_access constant jsonb:='{"error":"login_required"}';
  missing_topic constant jsonb:='{"error":"not_found"}';
  empty_catalog jsonb;
  catalog_with_progress jsonb;
  detail jsonb;
BEGIN
  INSERT INTO auth.users(id) VALUES(learner);
  INSERT INTO public.languages(code,name) VALUES('nl','Nederlands') ON CONFLICT DO NOTHING;
  INSERT INTO public.dictionaries(language_code,slug,name,kind,visibility,publication_state,minimum_subscription_tier)
    VALUES('nl','guest-library-fixture','Library fixture','curated','system','general','free')
    RETURNING id INTO dictionary;
  INSERT INTO public.dictionaries(language_code,slug,name,kind,visibility,publication_state,minimum_subscription_tier)
    VALUES('nl','guest-library-restricted','Restricted fixture','curated','system','general','premium')
    RETURNING id INTO restricted_dictionary;
  INSERT INTO public.word_entries(dictionary_id,language_code,headword,part_of_speech,source_rank,raw)
    SELECT dictionary,'nl','fixture-'||i,'zn',i,'{}'::jsonb FROM generate_series(1,28) i;
  WITH entries AS (
    INSERT INTO public.word_entries(dictionary_id,language_code,headword,part_of_speech,source_rank,raw)
      VALUES(restricted_dictionary,'nl','restricted-word','zn',1,'{}')
      RETURNING id,headword
  ), list AS (
    INSERT INTO public.word_lists(language_code,slug,name)
      VALUES('nl','guest-library-private','Restricted topic') RETURNING id
  ), publication AS (
    INSERT INTO private.guest_collections
      SELECT 'guest-library-private',id,'A1',1 FROM list RETURNING collection_id
  ), list_item AS (
    INSERT INTO public.word_list_items(list_id,word_id,rank)
      SELECT collection_id,entries.id,1 FROM publication CROSS JOIN entries
  )
  INSERT INTO private.guest_cards(collection_id,position,entry_id,word,definition)
    SELECT collection_id,1,entries.id,headword,'Restricted definition' FROM publication CROSS JOIN entries;

  FOR topic_index IN 1..44 LOOP
    slug:='guest-library-'||lpad(topic_index::text,2,'0');
    words_per_topic:=CASE WHEN topic_index<=12 THEN 28 ELSE 27 END;
    INSERT INTO public.word_lists(language_code,slug,name)
      VALUES('nl',slug,'Topic '||topic_index) RETURNING id INTO current_topic;
    INSERT INTO private.guest_collections VALUES(slug,current_topic,'A1',words_per_topic);
    INSERT INTO public.word_list_items(list_id,word_id,rank)
      SELECT current_topic,e.id,e.source_rank FROM public.word_entries e
      WHERE e.dictionary_id=dictionary AND e.source_rank<=words_per_topic;
    INSERT INTO private.guest_cards(collection_id,position,entry_id,word,definition,example)
      SELECT current_topic,e.source_rank,e.id,e.headword,'Definition '||e.source_rank,
        CASE WHEN e.source_rank=2 THEN 'Example 2' END
      FROM public.word_entries e WHERE e.dictionary_id=dictionary AND e.source_rank<=words_per_topic;
    IF topic_index=1 THEN
      INSERT INTO private.guest_collection_aliases VALUES('guest-library-legacy',current_topic);
    END IF;
  END LOOP;
  INSERT INTO private.guest_sessions(digest,expires_at,metered_by) VALUES
    (existing_session,now()+interval '1 hour',NULL),(fresh_session,now()+interval '1 hour',NULL),
    (expired_session,now()-interval '1 hour',NULL),(metered_session,now()+interval '1 hour',learner);
  INSERT INTO private.guest_reviews(digest,step,card_id,entry_id,rating)
    SELECT existing_session,position,c.id,entry_id,3 FROM private.guest_cards c
    JOIN private.guest_collections g ON g.collection_id=c.collection_id
    WHERE g.slug='guest-library-01' AND position<=20;

  UPDATE private.access_policy SET guests_enabled=false;
  ASSERT public.guest_library(NULL,existing_session)=no_access;
  UPDATE private.access_policy SET guests_enabled=true;
  ASSERT public.guest_library(NULL,NULL)=no_access;
  ASSERT public.guest_library(NULL,'malformed')=no_access;
  ASSERT public.guest_library(NULL,missing_session)=no_access;
  ASSERT public.guest_library(NULL,expired_session)=no_access;
  ASSERT public.guest_library(NULL,metered_session)=no_access;
  ASSERT public.guest_library('guest-library-private',existing_session)=missing_topic;
  ASSERT public.guest_library('unknown',existing_session)=missing_topic;

  detail:=public.guest_library(NULL,fresh_session);
  ASSERT detail->'words'='[]'::jsonb;
  empty_catalog:=detail->'collections';
  detail:=public.guest_library(NULL,existing_session);
  ASSERT detail->'words'='[]'::jsonb;
  catalog_with_progress:=detail->'collections';
  ASSERT jsonb_array_length(empty_catalog)=44 AND jsonb_array_length(catalog_with_progress)=44;
  ASSERT (SELECT sum((topic->>'count')::integer) FROM jsonb_array_elements(empty_catalog) topic)=1200;

  FOR topic_index IN 1..44 LOOP
    slug:='guest-library-'||lpad(topic_index::text,2,'0');
    expected_count:=CASE WHEN topic_index<=12 THEN 28 ELSE 27 END;
    ASSERT empty_catalog->(topic_index-1)=jsonb_build_object(
      'slug',slug,'title','Topic '||topic_index,'language','nl','level','A1',
      'count',expected_count,'started',0,'gamesAvailable',true);
    ASSERT catalog_with_progress->(topic_index-1)=
      (empty_catalog->(topic_index-1))||'{"started":20}'::jsonb;

    detail:=public.guest_library(slug,fresh_session);
    ASSERT detail->'collections'=empty_catalog;
    ASSERT detail->'words'=(SELECT jsonb_agg(jsonb_build_object(
      'word','fixture-'||i,'definition','Definition '||i,
      'example',CASE WHEN i=2 THEN 'Example 2' END,'started',false) ORDER BY i)
      FROM generate_series(1,expected_count) i);

    detail:=public.guest_library(slug,existing_session);
    ASSERT detail->'collections'=catalog_with_progress;
    ASSERT detail->'words'=(SELECT jsonb_agg(jsonb_build_object(
      'word','fixture-'||i,'definition','Definition '||i,
      'example',CASE WHEN i=2 THEN 'Example 2' END,'started',i<=20) ORDER BY i)
      FROM generate_series(1,expected_count) i);
  END LOOP;
  ASSERT public.guest_library('guest-library-legacy',existing_session)=
    public.guest_library('guest-library-01',existing_session);

  ASSERT has_function_privilege('service_role','public.guest_library(text,text)','execute');
  ASSERT NOT has_function_privilege('anon','public.guest_library(text,text)','execute');
  ASSERT NOT has_function_privilege('authenticated','public.guest_library(text,text)','execute');
  ASSERT NOT has_function_privilege('authenticator','public.guest_library(text,text)','execute');
  ASSERT NOT has_table_privilege('service_role','private.guest_active_cards','select');
END
$test$;

SET LOCAL ROLE service_role;
SELECT 1 / CASE WHEN (public.guest_library(NULL,repeat('2',64))->'collections')->0->>'slug'='guest-library-01'
  THEN 1 ELSE 0 END;
ROLLBACK;
