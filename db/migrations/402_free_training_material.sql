BEGIN;

-- A configured editorial starter activates the Free material boundary.
-- Self-hosted installations without an editorial starter retain their catalog.
CREATE INDEX dictionaries_personal_owner_language_idx
  ON public.dictionaries (owner_user_id, language_code) WHERE kind = 'user';

CREATE FUNCTION private.free_training_collection_v1(p_user uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT config.collection_id
  FROM private.starter_training_config config
  WHERE config.singleton AND config.collection_id IS NOT NULL
    AND private.effective_learning_tier_v1(p_user, statement_timestamp()) NOT IN ('premium', 'admin')
$$;

-- The caller still applies ordinary dictionary and collection permissions.
-- The optional entry argument supports the one-card check without reading the pool.
CREATE FUNCTION private.free_training_entries_v1(p_user uuid, p_collection uuid, p_entry uuid DEFAULT NULL)
RETURNS TABLE(entry_id uuid) LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT item.word_id FROM public.word_list_items item
  WHERE item.list_id = p_collection AND (p_entry IS NULL OR item.word_id = p_entry)
  UNION
  SELECT entry.id
  FROM public.dictionaries dictionary
  JOIN private.active_word_entries entry ON entry.dictionary_id = dictionary.id
  WHERE p_collection IS NOT NULL AND dictionary.kind = 'user' AND dictionary.owner_user_id = p_user
    AND entry.management_kind = 'user' AND (p_entry IS NULL OR entry.id = p_entry)
$$;

REVOKE ALL ON FUNCTION private.free_training_collection_v1(uuid),
  private.free_training_entries_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.entry_access_v1(p_user_id uuid, p_entry_id uuid, p_mode text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp'
AS $$
  WITH entitlement AS MATERIALIZED (
    SELECT CASE WHEN p_mode = 'train' THEN private.free_training_collection_v1(p_user_id) END AS collection
  )
  SELECT EXISTS(
    SELECT 1 FROM private.active_word_entries entry
    LEFT JOIN public.dictionaries dictionary ON dictionary.id = entry.dictionary_id
    CROSS JOIN entitlement
    WHERE entry.id = p_entry_id AND p_mode IN ('browse', 'train')
      AND (entitlement.collection IS NULL OR EXISTS (
        SELECT 1 FROM private.free_training_entries_v1(p_user_id, entitlement.collection, p_entry_id)
      ))
      AND CASE
        WHEN entry.dictionary_id IS NULL THEN true
        WHEN dictionary.kind = 'user' THEN dictionary.owner_user_id = p_user_id
          OR private.can_read_shared_author_entry_v1(p_user_id, entry.id)
        WHEN p_mode = 'browse' THEN public.can_browse_dictionary(p_user_id, entry.dictionary_id)
        WHEN p_mode = 'train' THEN public.can_access_dictionary(p_user_id, entry.dictionary_id, 'read')
        ELSE false
      END
  )
$$;

-- Keep the existing material, exercise and FSRS filters. Apply the plan scope
-- before vocabulary ranking, exercise expansion or scheduling.
DO $migration$
DECLARE
  routine regprocedure;
  definition text;
  raw_name text;
  next_name text;
  marker text;
  filter_sql text;
BEGIN
  FOR routine, raw_name, next_name IN VALUES
    ('private.training_recipe_eligible_cards_v1(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
      'raw_scope', 'vocabulary_selection'),
    ('private.training_scheduler_candidates_v2(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
      'raw_scope', 'vocabulary_selection'),
    ('private.training_extra_source_entries_v1(uuid,uuid,text,jsonb)'::regprocedure,
      'scope', 'entry_metadata')
  LOOP
    definition := pg_get_functiondef(routine);
    marker := raw_name || ' AS MATERIALIZED (';
    IF strpos(definition, marker) = 0 OR strpos(definition, next_name || ' AS MATERIALIZED (') = 0 THEN
      RAISE EXCEPTION 'Unexpected training scope in %', routine;
    END IF;
    definition := replace(definition, marker, 'unrestricted_material AS NOT MATERIALIZED (');
    filter_sql := format($filter$
      free_plan AS MATERIALIZED (SELECT private.free_training_collection_v1(p_user_id) AS collection),
      %1$I AS MATERIALIZED (
        SELECT material.id FROM unrestricted_material material
        WHERE (SELECT collection FROM free_plan) IS NULL
        UNION ALL
        SELECT material.id FROM unrestricted_material material
        JOIN private.free_training_entries_v1(p_user_id, (SELECT collection FROM free_plan)) allowed
          ON allowed.entry_id = material.id
        WHERE (SELECT collection FROM free_plan) IS NOT NULL
          AND (p_list_id IS NULL OR p_list_type = 'user' OR p_list_id = (SELECT collection FROM free_plan))
      ), %2$I
    $filter$, raw_name, next_name);
    EXECUTE replace(definition, next_name || ' AS MATERIALIZED (', filter_sql || ' AS MATERIALIZED (');
  END LOOP;
END
$migration$;


-- A new independent copy becomes a personal meaning. Require the Free source
-- to be trainable before it can acquire a new independent identity.
DO $copy$
DECLARE
  routine regprocedure;
  definition text;
  marker text;
  actor text;
BEGIN
  FOR routine, marker, actor IN VALUES
    ('private.commit_independent_copy_snapshot_v1(uuid,uuid,uuid,text,uuid,boolean,jsonb)'::regprocedure,
     'payload:=private.editable_personal_copy_v1(snapshot->''content'');', 'principal'),
    ('private.copy_legacy_owned_entry_v1(uuid,uuid,uuid,jsonb)'::regprocedure,
     '    SELECT notes INTO v_note FROM public.user_word_notes', 'p_user_id')
  LOOP
    definition := pg_get_functiondef(routine);
    IF strpos(definition, marker) = 0 THEN
      RAISE EXCEPTION 'Unexpected copy admission in %', routine;
    END IF;
    EXECUTE replace(definition, marker, format($sql$
      IF private.free_training_collection_v1(%1$I) IS NOT NULL
        AND NOT private.entry_access_v1(%1$I, p_source_entry_id, 'train') THEN
        RAISE EXCEPTION 'entry_not_accessible' USING ERRCODE='42501';
      END IF;
    $sql$, actor) || marker);
  END LOOP;
END
$copy$;

CREATE FUNCTION public.is_meaning_outside_free_training_v1(p_entry_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  principal uuid := (SELECT auth.uid());
  collection uuid;
BEGIN
  IF principal IS NULL THEN RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501'; END IF;
  collection := private.free_training_collection_v1(principal);
  RETURN collection IS NOT NULL
    AND private.entry_access_v1(principal, p_entry_id, 'browse')
    AND NOT EXISTS (SELECT 1 FROM private.free_training_entries_v1(principal, collection, p_entry_id));
END;
$$;
REVOKE ALL ON FUNCTION public.is_meaning_outside_free_training_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_meaning_outside_free_training_v1(uuid) TO authenticated;

CREATE FUNCTION public.read_training_override_entry_v1(p_entry_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH actor AS (SELECT auth.uid() AS id)
  SELECT CASE WHEN actor.id IS NOT NULL AND private.entry_access_v1(actor.id, p_entry_id, 'train')
    THEN public.fetch_dictionary_entry_by_id_gated(p_entry_id) END
  FROM actor
$$;
REVOKE ALL ON FUNCTION public.read_training_override_entry_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_training_override_entry_v1(uuid) TO authenticated;

-- Training-only catalogs. Readable Library sources and preferences keep their
-- existing contract; training exposes the editorial list and own dictionary.
CREATE FUNCTION public.get_training_dictionary_sources_v1(p_user_id uuid, p_language_code text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR p_user_id IS DISTINCT FROM (SELECT auth.uid()) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  IF private.free_training_collection_v1(p_user_id) IS NULL THEN
    RETURN public.get_available_dictionary_sources(p_user_id, p_language_code);
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', d.id, 'language_code', d.language_code, 'slug', d.slug, 'name', d.name,
      'kind', d.kind, 'visibility', d.visibility, 'is_editable', d.is_editable, 'entry_count', counts.total
    ) ORDER BY d.id)
    FROM public.dictionaries d
    CROSS JOIN LATERAL (
      SELECT count(*) AS total FROM private.active_word_entries entry
      WHERE entry.dictionary_id = d.id AND entry.management_kind = 'user'
    ) counts
    WHERE d.owner_user_id = p_user_id AND d.kind = 'user' AND d.language_code = p_language_code
      AND counts.total > 0
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.get_training_dictionary_sources_v1(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_training_dictionary_sources_v1(uuid,text) TO authenticated;

DO $catalog$
DECLARE
  routine regprocedure;
  definition text;
  old_sql text;
  new_sql text;
BEGIN
  FOR routine, old_sql, new_sql IN VALUES
    ('public.get_enabled_curated_training_list_ids_v1(text)'::regprocedure,
      'WHERE l.language_code=p_language_code',
      'WHERE l.language_code=p_language_code
        AND l.id = COALESCE((SELECT private.free_training_collection_v1(principal)), l.id)'),
    ('private.training_collection_catalog_cohort_v1(uuid,text,text,uuid,text,integer,uuid[])'::regprocedure,
      'WHERE member.dictionary_id IS NULL OR',
      'WHERE ((SELECT collection FROM free_plan) IS NULL OR member.id IN (SELECT entry_id FROM free_entries))
        AND (member.dictionary_id IS NULL OR'),
    ('private.training_collection_catalog_cohort_v2(uuid,text,text,uuid,text,integer,uuid[],text)'::regprocedure,
      'WHERE member.dictionary_id IS NULL OR',
      'WHERE ((SELECT collection FROM free_plan) IS NULL OR member.id IN (SELECT entry_id FROM free_entries))
        AND (member.dictionary_id IS NULL OR')
  LOOP
    definition := pg_get_functiondef(routine);
    IF strpos(definition, old_sql) = 0 THEN
      RAISE EXCEPTION 'Unexpected training catalog in %', routine;
    END IF;
    IF routine <> 'public.get_enabled_curated_training_list_ids_v1(text)'::regprocedure THEN
      IF strpos(definition, '), counts AS MATERIALIZED (') = 0
        OR strpos(definition, 'member.id IN(SELECT entry_id FROM borrowed_shared)))') = 0 THEN
        RAISE EXCEPTION 'Unexpected collection count in %', routine;
      END IF;
      definition := replace(definition, '), counts AS MATERIALIZED (', '),
        free_plan AS MATERIALIZED (SELECT private.free_training_collection_v1(p_user_id) AS collection),
        free_entries AS MATERIALIZED (
          SELECT allowed.entry_id FROM free_plan
          CROSS JOIN LATERAL private.free_training_entries_v1(p_user_id, free_plan.collection) allowed
          WHERE free_plan.collection IS NOT NULL
        ), counts AS MATERIALIZED (');
      definition := replace(definition, 'member.id IN(SELECT entry_id FROM borrowed_shared)))',
        'member.id IN(SELECT entry_id FROM borrowed_shared))))');
    END IF;
    EXECUTE replace(definition, old_sql, new_sql);
  END LOOP;
END
$catalog$;


-- Explain the plan boundary separately from recipe filters. Only the selected
-- collection is counted, using its membership index, in the existing request.
DO $availability$
DECLARE
  definition text := pg_get_functiondef(
    'public.read_training_recipe_availability_v1(uuid,text[],uuid,text,jsonb,text)'::regprocedure);
  marker constant text := ' RETURN jsonb_build_object(''dueToday'',v_due';
BEGIN
  IF strpos(definition, marker) = 0 OR strpos(definition, ' v_words bigint:=0;') = 0 THEN
    RAISE EXCEPTION 'Unexpected recipe availability reader';
  END IF;
  definition := replace(definition, ' v_words bigint:=0;',
    ' v_words bigint:=0; v_free_collection uuid; v_excluded bigint:=0;');
  EXECUTE replace(definition, marker, $sql$
    v_free_collection := private.free_training_collection_v1(p_user_id);
    IF v_free_collection IS NOT NULL AND p_list_id IS NOT NULL AND p_list_type='user' THEN
      SELECT count(*) INTO v_excluded
      FROM public.user_word_list_items item
      JOIN private.active_word_entries entry ON entry.id=item.word_id
      WHERE item.list_id=p_list_id AND item.word_id NOT IN (
        SELECT entry_id FROM private.free_training_entries_v1(p_user_id, v_free_collection)
      );
    END IF;
    RETURN jsonb_build_object('freeMaterialLimited', v_free_collection IS NOT NULL,
      'collectionMeaningsOutsideFree', v_excluded, 'dueToday',v_due$sql$);
END
$availability$;

NOTIFY pgrst, 'reload schema';
COMMIT;
