BEGIN;

CREATE OR REPLACE VIEW private.active_standalone_idioms_v1 AS
SELECT n.id AS node_id, e.id AS entry_id, r.source_entry_key, r.manifest_checksum,
       r.definition_fingerprint, r.classification_revision
FROM private.standalone_idiom_registry r
JOIN public.dictionaries d ON d.slug=r.dictionary_slug AND d.language_code=r.language_code AND d.kind='curated'
JOIN private.source_entry_bindings b ON b.dictionary_id=d.id AND b.binding_state='active'
 AND b.identity_scheme_version=r.identity_scheme_version AND b.source_entry_key=r.source_entry_key
 AND b.manifest_checksum=r.manifest_checksum AND b.content_fingerprint=r.content_fingerprint
-- Resolve the registry and its active binding before inspecting entry JSON.
-- Keep the lookup parameterized even when the planner underestimates JSON selectivity.
JOIN LATERAL (
 SELECT id, dictionary_id, management_kind, language_code, raw
 FROM private.active_word_entries WHERE id=b.word_entry_id OFFSET 0
) e ON e.dictionary_id=d.id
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

COMMIT;
