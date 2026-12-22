BEGIN;

-- Dictionary editions supply classifications separately. Bind them to source
-- identities and exact revisions, never to server-specific entry or node IDs.
-- An installation with an empty registry retains all embedded idiom support.
CREATE TABLE private.standalone_idiom_registry (
  dictionary_slug text NOT NULL CHECK (btrim(dictionary_slug) <> ''),
  language_code text NOT NULL CHECK (btrim(language_code) <> ''),
  identity_scheme_version text NOT NULL CHECK (btrim(identity_scheme_version) <> ''),
  source_entry_key text NOT NULL CHECK (btrim(source_entry_key) <> ''),
  manifest_checksum text NOT NULL CHECK (manifest_checksum ~ '^[0-9a-f]{64}$'),
  content_fingerprint text NOT NULL CHECK (content_fingerprint ~ '^[0-9a-f]{64}$'),
  definition_fingerprint text NOT NULL CHECK (definition_fingerprint ~ '^[0-9a-f]{64}$'),
  classification_revision text NOT NULL CHECK (classification_revision ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (dictionary_slug, language_code, identity_scheme_version, source_entry_key, manifest_checksum)
);
ALTER TABLE private.standalone_idiom_registry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.standalone_idiom_registry
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

-- Resolve only active, single-sense source records. A future import, including
-- retirement or a change to the text, cannot inherit an old classification.
CREATE VIEW private.active_standalone_idioms_v1 AS
SELECT n.id AS node_id, e.id AS entry_id, r.source_entry_key, r.manifest_checksum,
       r.definition_fingerprint, r.classification_revision
FROM private.standalone_idiom_registry r
JOIN public.dictionaries d ON d.slug=r.dictionary_slug AND d.language_code=r.language_code AND d.kind='curated'
JOIN private.source_entry_bindings b ON b.dictionary_id=d.id AND b.binding_state='active'
 AND b.identity_scheme_version=r.identity_scheme_version AND b.source_entry_key=r.source_entry_key
 AND b.manifest_checksum=r.manifest_checksum AND b.content_fingerprint=r.content_fingerprint
JOIN private.active_word_entries e ON e.id=b.word_entry_id AND e.dictionary_id=d.id
 AND e.management_kind='source' AND e.language_code=d.language_code
JOIN private.platform_v2_content_nodes n ON n.entry_id=e.id AND n.binding_state='active'
 AND n.parent_content_node_id IS NULL AND n.kind='definition'
 AND n.diagnostic_locator='raw.meanings[0].definition' AND n.source_text_fingerprint=r.definition_fingerprint
WHERE e.raw#>>'{_source,source_entry_key}'=r.source_entry_key
 AND e.raw#>>'{_source,identity_scheme_version}'=r.identity_scheme_version
 AND CASE WHEN jsonb_typeof(e.raw->'meanings')='array' THEN jsonb_array_length(e.raw->'meanings')=1 ELSE false END
 AND NULLIF(btrim(n.canonical_source_text),'') IS NOT NULL
 AND n.canonical_source_text=normalize(btrim(e.raw#>>'{meanings,0,definition}'), NFC)
 AND NOT private.dictionary_entry_reference_only_v1(e.management_kind,e.raw);
REVOKE ALL ON private.active_standalone_idioms_v1
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

-- "All words" can introduce an expression whose ordinary meaning has never
-- been studied. Only an actual member of this learner's active idiom run can
-- use that route. Access is checked again after selection and at grading.
CREATE FUNCTION private.standalone_idiom_member_v1(p_user uuid, p_target uuid, p_session uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.training_active_runs a
    JOIN public.training_sessions s ON s.id=a.session_id AND s.user_id=a.user_id
    JOIN public.training_session_exercise_members m ON m.session_id=s.id AND m.target_id=p_target
    JOIN private.platform_v2_training_exercise_targets t ON t.id=m.target_id AND t.family='idiom'
      AND t.visibility_state='active'
    JOIN private.active_standalone_idioms_v1 i ON i.node_id=t.content_node_id AND i.entry_id=t.entry_id
      AND i.definition_fingerprint=t.source_text_fingerprint
    WHERE a.user_id=p_user AND (p_session IS NULL OR s.id=p_session)
      AND s.exercise_family='idiom' AND s.training_filter->>'sourceWordStatus'='all'
      AND s.superseded_at IS NULL AND s.completed_at IS NULL AND s.expires_at>private.training_reference_now_v1()
      AND m.unavailable_at IS NULL AND private.entry_access_v1(p_user,t.entry_id,'train')
  )
$$;
REVOKE ALL ON FUNCTION private.standalone_idiom_member_v1(uuid,uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, supabase_auth_admin;

-- Preserve existing entitlement, list, vocabulary, scheduling and session
-- checks. Require each anchor to match its intended routine exactly.
DO $source$
DECLARE
  routine regprocedure := 'private.training_idiom_source_nodes_v1(uuid,text,uuid,text,jsonb)'::regprocedure;
  body text := pg_get_functiondef(routine);
  marker text;
  replacement text;
BEGIN
  FOR marker, replacement IN VALUES
    ($a$node.diagnostic_locator AS expression_source_path$a$,
     $b$CASE WHEN node.kind='definition' THEN 'headword' ELSE node.diagnostic_locator END AS expression_source_path$b$),
    ($a$WHERE node.kind = 'idiom'$a$,
     $b$WHERE node.kind IN ('idiom','definition')$b$),
    ($a$AND (
                   SELECT count(*)$a$,
     $b$AND ((node.kind='definition' AND node.id IN (SELECT node_id FROM private.active_standalone_idioms_v1))
                 OR (node.kind='idiom' AND (
                   SELECT count(*)$b$),
    ($a$AND NOT EXISTS (
                   SELECT 1
                     FROM private.platform_v2_training_exercise_targets AS stale$a$,
     $b$))
               AND NOT EXISTS (
                   SELECT 1
                     FROM private.platform_v2_training_exercise_targets AS stale$b$)
  LOOP
    IF cardinality(string_to_array(body, marker)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected idiom source signature in %: %', routine, marker;
    END IF;
    body := replace(body,marker,replacement);
  END LOOP;
  EXECUTE body;
END
$source$;

-- The definition is both the stable training target and the explanation
-- of a standalone headword. Embedded expressions keep their own children.
DO $projection$
DECLARE
  routine regprocedure;
  body text;
  marker text;
  replacement text;
BEGIN
  FOR routine,marker,replacement IN VALUES
    ('private.validate_platform_v2_training_exercise_target_v1()'::regprocedure,
     $a$v_node.kind IS DISTINCT FROM 'idiom' THEN$a$,
     $b$v_node.kind IS DISTINCT FROM 'idiom' AND NOT EXISTS (
        SELECT 1 FROM private.active_standalone_idioms_v1 i
        WHERE i.node_id=NEW.content_node_id AND i.entry_id=NEW.entry_id
     ) THEN$b$),
    ('private.project_idiom_training_candidate_v1(uuid,uuid)'::regprocedure,
     $a$AND expression.kind = 'idiom'$a$,
     $b$AND (expression.kind='idiom' OR (expression.kind='definition' AND EXISTS (
           SELECT 1 FROM private.active_standalone_idioms_v1 i WHERE i.node_id=expression.id
       )))$b$),
    ('private.project_idiom_training_candidate_v1(uuid,uuid)'::regprocedure,
     $a$'expressionSourcePath', expression.diagnostic_locator$a$,
     $b$'expressionSourcePath', CASE WHEN expression.kind='definition' THEN 'headword' ELSE expression.diagnostic_locator END$b$),
    ('private.project_idiom_training_candidate_v1(uuid,uuid)'::regprocedure,
     $a$child.parent_content_node_id = expression.id
             AND child.kind = 'idiom-explanation'$a$,
     $b$((expression.kind='idiom' AND child.parent_content_node_id=expression.id AND child.kind='idiom-explanation')
               OR (expression.kind='definition' AND child.id=expression.id))$b$),
    ('private.project_idiom_training_candidate_v1(uuid,uuid)'::regprocedure,
     $a$child.parent_content_node_id = expression.id
             AND child.kind = 'example'$a$,
     $b$child.kind='example' AND child.entry_id=expression.entry_id
             AND ((expression.kind='idiom' AND child.parent_content_node_id=expression.id)
               OR (expression.kind='definition' AND child.parent_content_node_id IS NULL
                   AND child.diagnostic_locator ~ '^raw[.]meanings[[]0[]][.]examples[[][0-9]+[]]$'))$b$),
    ('private.platform_v2_idiom_exercise_candidates_v2(uuid,text,integer,integer,uuid,text,text,jsonb)'::regprocedure,
     $a$child.parent_content_node_id = source_nodes.content_node_id
                     AND child.kind = 'idiom-explanation'$a$,
     $b$((source_nodes.expression_source_path<>'headword' AND child.parent_content_node_id=source_nodes.content_node_id AND child.kind='idiom-explanation')
                       OR (source_nodes.expression_source_path='headword' AND child.id=source_nodes.content_node_id AND child.kind='definition'))$b$),
    ('private.platform_v2_idiom_exercise_candidates_v2(uuid,text,integer,integer,uuid,text,text,jsonb)'::regprocedure,
     $a$child.parent_content_node_id = source_nodes.content_node_id
                     AND child.kind = 'example'$a$,
     $b$child.kind='example' AND child.entry_id=source_nodes.entry_id
                     AND ((source_nodes.expression_source_path<>'headword' AND child.parent_content_node_id=source_nodes.content_node_id)
                       OR (source_nodes.expression_source_path='headword' AND child.parent_content_node_id IS NULL
                           AND child.diagnostic_locator ~ '^raw[.]meanings[[]0[]][.]examples[[][0-9]+[]]$'))$b$)
  LOOP
    body := pg_get_functiondef(routine);
    IF cardinality(string_to_array(body, marker)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected idiom projection signature in %: %', routine, marker;
    END IF;
    EXECUTE replace(body, marker, replacement);
  END LOOP;
END
$projection$;

DO $session$
DECLARE
  routine regprocedure;
  body text;
  marker text;
  replacement text;
  required_count integer;
BEGIN
  FOR routine, marker, replacement, required_count IN VALUES
    ('public.read_platform_v2_training_exercise_target_v1(uuid,text)'::regprocedure,
     $a$OR private.platform_v2_training_ordinary_meaning_eligible_v1($a$,
     $b$OR private.standalone_idiom_member_v1(p_user_id,target.id,NULL)
           OR private.platform_v2_training_ordinary_meaning_eligible_v1($b$, 1),
    ('public.read_platform_v2_training_exercise_target_v1(uuid,text)'::regprocedure,
     $a$AND node.source_text_fingerprint = target.source_text_fingerprint$a$,
     $b$AND node.source_text_fingerprint = target.source_text_fingerprint
               AND (target.family<>'idiom' OR node.kind='idiom'
                    OR EXISTS (SELECT 1 FROM private.active_standalone_idioms_v1 i WHERE i.node_id=node.id))$b$, 1),
    ('private.reserve_next_exercise_training_card_v1(uuid,uuid,uuid,text)'::regprocedure,
     $a$OR NOT private.platform_v2_training_ordinary_meaning_eligible_v1(p_user_id,target.entry_id)$a$,
     $b$OR NOT (private.platform_v2_training_ordinary_meaning_eligible_v1(p_user_id,target.entry_id)
      OR (p_family='idiom' AND private.standalone_idiom_member_v1(p_user_id,target.id,p_session_id)))$b$, 1),
    ('private.training_idiom_session_response_v1(uuid,uuid)'::regprocedure,
     $a$AND private.platform_v2_training_ordinary_meaning_eligible_v1(
                 p_user_id,
                 target.entry_id
             )$a$,
     $b$AND (private.platform_v2_training_ordinary_meaning_eligible_v1(p_user_id,target.entry_id)
                  OR private.standalone_idiom_member_v1(p_user_id,target.id,p_session_id))$b$, 1),
    ('public.read_platform_v2_idiom_training_session_next(uuid,uuid)'::regprocedure,
     $a$AND private.platform_v2_training_ordinary_meaning_eligible_v1(
               p_user_id,
               target.entry_id
           )$a$,
     $b$AND (private.platform_v2_training_ordinary_meaning_eligible_v1(p_user_id,target.entry_id)
                OR private.standalone_idiom_member_v1(p_user_id,target.id,p_session_id))$b$, 1),
    ('private.perform_platform_v2_idiom_exercise_action_v1(uuid,uuid,text,text,uuid,uuid,jsonb)'::regprocedure,
     $a$AND kind = 'idiom'$a$,
     $b$AND (kind='idiom' OR (kind='definition' AND EXISTS (
           SELECT 1 FROM private.active_standalone_idioms_v1 i
           WHERE i.node_id=v_target.content_node_id AND i.entry_id=v_target.entry_id
       )))$b$, 2),
    ('private.perform_platform_v2_idiom_exercise_action_v1(uuid,uuid,text,text,uuid,uuid,jsonb)'::regprocedure,
     $a$OR private.current_training_target_permitted_v1$a$,
     $b$OR (p_training_session_id IS NOT NULL AND private.standalone_idiom_member_v1(p_user_id,p_target_id,p_training_session_id))
       OR private.current_training_target_permitted_v1$b$, 1)
  LOOP
    body := pg_get_functiondef(routine);
    IF cardinality(string_to_array(body, marker)) <> required_count+1 THEN
      RAISE EXCEPTION 'Unexpected idiom session signature in %: %', routine, marker;
    END IF;
    EXECUTE replace(body,marker,replacement);
  END LOOP;
END
$session$;

COMMIT;
