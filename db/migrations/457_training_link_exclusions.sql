BEGIN;

-- A migrated meaning has a single schedule, even if its destination is
-- temporarily disabled. Entitlements control display, never the ownership of
-- an existing schedule. Deleting the link restores ordinary source selection.
CREATE FUNCTION private.training_link_excluded(p_user_id uuid, p_entry_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM private.training_links l
    WHERE l.user_id = p_user_id AND l.source_entry_id = p_entry_id
  )
$$;
REVOKE ALL ON FUNCTION private.training_link_excluded(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

-- Keep user-managed exclusions independent. Restoring one of those must
-- never undo a transfer. This also covers latched meaning cards and reviews.
CREATE OR REPLACE FUNCTION private.training_pair_excluded_v1(
  p_user_id uuid, p_family text, p_entry_id uuid, p_node_id uuid,
  p_fingerprint text, p_card_type_id text
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM private.training_pair_exclusions
    WHERE user_id = p_user_id AND restored_at IS NULL
      AND pair_key = private.training_pair_key_v1(
        p_family,p_entry_id,p_node_id,p_fingerprint,p_card_type_id))
    OR (p_family='meaning' AND p_card_type_id IN ('word-to-definition','definition-to-word')
      AND (private.training_link_excluded(p_user_id,p_entry_id)
        OR EXISTS (SELECT 1 FROM private.training_headword_exclusions
          WHERE user_id=p_user_id AND restored_at IS NULL AND entry_id=p_entry_id)));
$$;

-- Reuse the pre-vocabulary, pre-sibling exclusion set for both the queue
-- and recipe counts. Read the user's links once, not once per candidate.
DO $queues$
DECLARE
  routine regprocedure;
  body text;
  marker constant text := 'reference_only_ids AS MATERIALIZED (';
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'private.training_recipe_eligible_cards_v1(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure,
    'private.training_scheduler_candidates_v2(uuid,text[],uuid,text,text,text,uuid[],text[],jsonb,boolean,boolean)'::regprocedure
  ] LOOP
    body := pg_get_functiondef(routine);
    IF cardinality(string_to_array(body, marker)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected queue exclusion set in %', routine;
    END IF;
    EXECUTE replace(body, marker, marker || '
      SELECT l.source_entry_id AS id FROM private.training_links l WHERE l.user_id=p_user_id
      UNION ALL');
  END LOOP;
END
$queues$;

-- Count only independently trainable meanings in training and progress.
-- History, dictionary browsing, exercise nodes and game membership remain intact.
DO $paths$
DECLARE
  routine regprocedure;
  body text;
  marker text;
  predicate text;
BEGIN
  FOR routine, marker, predicate IN VALUES
    ('public.get_training_material_progress_v1(text)'::regprocedure,
     'WHERE w.language_code=p_language_code',
     'w.id NOT IN (SELECT source_entry_id FROM private.training_links WHERE user_id=principal)'),
    ('public.get_word_progress_v1(text,uuid[],uuid,uuid)'::regprocedure,
     'WHERE e.language_code = p_language_code',
     'e.id NOT IN (SELECT source_entry_id FROM private.training_links WHERE user_id=principal)'),
    ('private.training_collection_catalog_cohort_v1(uuid,text,text,uuid,text,integer,uuid[])'::regprocedure,
     'JOIN private.active_word_entries entry ON entry.id=item.word_id',
     'entry.id NOT IN (SELECT source_entry_id FROM private.training_links WHERE user_id=p_user_id)'),
    ('private.training_collection_catalog_cohort_v2(uuid,text,text,uuid,text,integer,uuid[],text)'::regprocedure,
     'JOIN private.active_word_entries entry ON entry.id=item.word_id',
     'entry.id NOT IN (SELECT source_entry_id FROM private.training_links WHERE user_id=p_user_id)'),
    ('public.training_source_keys_v1(text)'::regprocedure,
     'AND NOT private.is_pointer_only_dictionary_entry_v1(e.raw)',
     'e.id NOT IN (SELECT source_entry_id FROM private.training_links WHERE user_id=(SELECT id FROM actor))'),
    ('private.current_training_permit_binding_valid_v1(private.training_current_card_permits)'::regprocedure,
     'AND entry.content_version=p.content_version',
     '(p.target_id IS NOT NULL OR NOT private.training_link_excluded(p.user_id,p.entry_id))'),
    ('public.record_card_view(uuid,uuid,text)'::regprocedure,
     'WHERE id = p_entry_id',
     'NOT private.training_link_excluded(p_user_id,p_entry_id)')
  LOOP
    body := pg_get_functiondef(routine);
    IF cardinality(string_to_array(body, marker)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected training projection in %', routine;
    END IF;
    EXECUTE replace(body, marker, marker || ' AND ' || predicate);
  END LOOP;
END
$paths$;

-- The next read of an active run replans only its unconsumed remainder.
-- Use a statement trigger so a bulk import invalidates a run just once.
CREATE FUNCTION private.training_links_changed_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.training_sessions s
  SET external_state_revision = s.external_state_revision + 1
  FROM public.training_active_runs a
  WHERE a.session_id = s.id AND s.user_id = a.user_id
    AND a.user_id IN (SELECT user_id FROM changed_links)
    AND s.exercise_family = 'meaning' AND s.completed_at IS NULL
    AND s.superseded_at IS NULL;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.training_links_changed_v1()
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

CREATE TRIGGER training_links_applied AFTER INSERT ON private.training_links
  REFERENCING NEW TABLE AS changed_links FOR EACH STATEMENT
  EXECUTE FUNCTION private.training_links_changed_v1();
CREATE TRIGGER training_links_removed AFTER DELETE ON private.training_links
  REFERENCING OLD TABLE AS changed_links FOR EACH STATEMENT
  EXECUTE FUNCTION private.training_links_changed_v1();

-- Older readers combine history (today's real actions) and active state.
-- Filter only inventory, learned and due counts. Never rewrite activity.
DO $stats$
DECLARE
  routine regprocedure;
  body text;
  marker text;
  key_column text;
BEGIN
  FOR routine, marker, key_column IN VALUES
    ('public.get_training_stats(uuid,text[],uuid,text)'::regprocedure,
     'WHERE s.user_id = p_user_id', 's.entry_id'),
    ('public.get_training_stats(uuid,text[],uuid,text)'::regprocedure,
     'JOIN private.active_word_entries available ON available.id=scope.id', 'scope.id'),
    ('public.get_scenario_stats(uuid,text,uuid,text)'::regprocedure,
     'WHERE (w.dictionary_id IS NULL OR can_access_dictionary(p_user_id, w.dictionary_id, ''read''))', 'w.id'),
    ('public.get_scenario_word_stats(uuid,uuid,text)'::regprocedure,
     'WHERE w.id = p_word_id', 'w.id'),
    ('private.training_local_daily_stats_v1(uuid,text[],uuid,text,text)'::regprocedure,
     'WHERE s.user_id = p_user_id', 's.entry_id'),
    ('private.training_local_daily_stats_v1(uuid,text[],uuid,text,text)'::regprocedure,
     'WHERE status.user_id = p_user_id', 'status.entry_id'),
    ('private.training_local_daily_stats_v1(uuid,text[],uuid,text,text)'::regprocedure,
     'FROM accessible_entries WHERE archived_at IS NULL', 'id')
  LOOP
    body := pg_get_functiondef(routine);
    IF cardinality(string_to_array(body, marker)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected training statistics definition in %', routine;
    END IF;
    EXECUTE replace(body, marker, marker || ' AND ' || key_column ||
      ' NOT IN (SELECT source_entry_id FROM private.training_links WHERE user_id=p_user_id)');
  END LOOP;
END
$stats$;

COMMIT;
