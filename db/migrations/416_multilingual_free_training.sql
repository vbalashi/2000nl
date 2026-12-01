BEGIN;

-- NULL means an unrestricted tier or an installation without any editorial
-- configuration. An empty array keeps Free restricted if configured material
-- becomes inaccessible or malformed.
CREATE FUNCTION private.free_training_collections_v2(p_user uuid)
RETURNS uuid[] LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN private.effective_learning_tier_v1(p_user, statement_timestamp()) IN ('premium','admin')
      OR (NOT EXISTS (SELECT 1 FROM private.starter_training_config WHERE collection_id IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM private.starter_training_languages))
    THEN NULL
    ELSE ARRAY(SELECT starter.collection_id FROM private.starter_training_catalog_v1(p_user) starter)
  END
$$;

CREATE FUNCTION private.free_training_entries_v2(p_user uuid, p_collections uuid[], p_entry uuid DEFAULT NULL)
RETURNS TABLE(entry_id uuid) LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT item.word_id
  FROM public.word_list_items item
  WHERE item.list_id = ANY(p_collections) AND (p_entry IS NULL OR item.word_id = p_entry)
  UNION
  SELECT entry.id
  FROM public.dictionaries dictionary
  JOIN private.active_word_entries entry ON entry.dictionary_id = dictionary.id
  WHERE p_collections IS NOT NULL AND dictionary.kind = 'user' AND dictionary.owner_user_id = p_user
    AND entry.management_kind = 'user' AND (p_entry IS NULL OR entry.id = p_entry)
$$;

REVOKE ALL ON FUNCTION private.free_training_collections_v2(uuid),
  private.free_training_entries_v2(uuid,uuid[],uuid)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

-- Change only the entitlement projection in each consumer. Keep existing
-- admission, material selection, lifecycle, progress and scheduling logic.
DO $upgrade$
DECLARE
  routine regprocedure;
  definition text;
  previous text;
BEGIN
  FOR routine IN SELECT unnest(ARRAY[
    'private.entry_access_v1(uuid,uuid,text)'::regprocedure,
    'private.training_recipe_eligible_cards_v1(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
    'private.training_scheduler_candidates_v2(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
    'private.training_extra_source_entries_v1(uuid,uuid,text,jsonb)'::regprocedure,
    'private.commit_independent_copy_snapshot_v1(uuid,uuid,uuid,text,uuid,boolean,jsonb)'::regprocedure,
    'private.copy_legacy_owned_entry_v1(uuid,uuid,uuid,jsonb)'::regprocedure,
    'public.is_meaning_outside_free_training_v1(uuid)'::regprocedure,
    'public.get_training_dictionary_sources_v1(uuid,text)'::regprocedure,
    'public.get_enabled_curated_training_list_ids_v1(text)'::regprocedure,
    'private.training_collection_catalog_cohort_v1(uuid,text,text,uuid,text,integer,uuid[])'::regprocedure,
    'private.training_collection_catalog_cohort_v2(uuid,text,text,uuid,text,integer,uuid[],text)'::regprocedure,
    'public.read_training_recipe_availability_v1(uuid,text[],uuid,text,jsonb,text)'::regprocedure
  ]) LOOP
    definition := pg_get_functiondef(routine);
    IF strpos(definition, 'private.free_training_collection_v1(') = 0 THEN
      RAISE EXCEPTION 'Missing scalar Free entitlement in %', routine;
    END IF;
    definition := replace(definition, 'private.free_training_collection_v1(', 'private.free_training_collections_v2(');
    definition := replace(definition, 'private.free_training_entries_v1(', 'private.free_training_entries_v2(');
    previous := definition;
    IF routine IN (
      'private.training_recipe_eligible_cards_v1(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
      'private.training_scheduler_candidates_v2(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
      'private.training_extra_source_entries_v1(uuid,uuid,text,jsonb)'::regprocedure
    ) THEN
      definition := replace(definition, 'p_list_id = (SELECT collection FROM free_plan)',
        'p_list_id = ANY((SELECT collection FROM free_plan)::uuid[])');
    ELSIF routine = 'public.get_enabled_curated_training_list_ids_v1(text)'::regprocedure THEN
      definition := replace(definition, 'l.id = COALESCE((SELECT private.free_training_collections_v2(principal)), l.id)',
        'COALESCE(l.id = ANY((SELECT private.free_training_collections_v2(principal))::uuid[]), true)');
    ELSIF routine = 'public.read_training_recipe_availability_v1(uuid,text[],uuid,text,jsonb,text)'::regprocedure THEN
      definition := replace(definition, 'v_free_collection uuid;', 'v_free_collection uuid[];');
    ELSIF routine = 'public.is_meaning_outside_free_training_v1(uuid)'::regprocedure THEN
      definition := replace(definition, 'collection uuid;', 'collection uuid[];');
    ELSE
      EXECUTE definition;
      CONTINUE;
    END IF;
    IF definition = previous THEN
      RAISE EXCEPTION 'Unexpected scalar collection consumer in %', routine;
    END IF;
    EXECUTE definition;
  END LOOP;
END
$upgrade$;

-- Identify editorial starters by operator configuration for all tiers. The
-- Library may have other collections with the same translated display name.
DO $catalog$
DECLARE
  definition text := pg_get_functiondef('public.get_available_word_lists(uuid,text,text)'::regprocedure);
  marker constant text := '''list_type'', ''curated'',';
BEGIN
  IF cardinality(string_to_array(definition, marker)) <> 2 THEN
    RAISE EXCEPTION 'Unexpected curated list projection';
  END IF;
  EXECUTE replace(definition, marker, marker || '
            ''is_starter'', l.id IN (SELECT starter.collection_id FROM private.starter_training_catalog_v1(p_user_id) starter),');
END
$catalog$;

NOTIFY pgrst, 'reload schema';
COMMIT;
