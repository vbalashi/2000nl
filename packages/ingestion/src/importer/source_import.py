from __future__ import annotations

from importer.source_profile import source_profile_value

from dataclasses import dataclass, field
from collections.abc import Callable
import hashlib
import json
from pathlib import Path
import time
from typing import Optional
from uuid import uuid4

import psycopg2
import psycopg2.extras

from importer.db import (
    ensure_dictionary,
    ensure_dictionary_schema,
    ensure_language,
    ensure_word_list,
    refresh_dictionary_search_documents,
)
from importer.dictionary_entry_parser import parse_dictionary_payload
from importer.reconciliation import load_reconciliation_plan
from importer.source_refresh import SourceRefreshPlan, load_source_refresh_plan
from importer.staged_import import apply_staged_content
from importer.source_manifest import (
    SourceArtifact,
    artifact_raw_fingerprint,
    load_source_manifest,
    platform_v2_content_node_inputs,
    semantic_content_fingerprint,
    stored_raw_fingerprint,
)
from importer.word_forms import explicit_search_forms, source_search_forms


@dataclass
class SourceImportStats:
    total_files: int
    matched: int = 0
    inserted: int = 0
    changed: int = 0
    retired: int = 0
    ambiguous: int = 0
    rejected: int = 0
    nt2_linked: int = 0
    nt2_skipped: int = 0
    processed: int = 0
    no_op: bool = False
    run_id: Optional[str] = None
    stage_metrics: dict = field(default_factory=dict)

    @property
    def updated(self) -> int:
        return self.changed


def _uuid_set_checksum(values: set[str]) -> str:
    canonical = "\n".join(sorted(values)).encode("utf-8")
    return hashlib.sha256(canonical).hexdigest()


def _ordinal_independent_fingerprint(payload: dict) -> str:
    content = dict(payload)
    content.pop("meaning_id", None)
    return semantic_content_fingerprint(content)


def _verify_source_schema(cursor) -> None:
    cursor.execute(
        """
        select
            to_regclass('private.dictionary_import_runs'),
            to_regclass('private.source_entry_bindings'),
            to_regclass('private.platform_v2_headword_groups'),
            to_regclass('private.platform_v2_content_nodes'),
            to_regprocedure(
                'private.reconcile_platform_v2_content_nodes(uuid,text,jsonb)'
            ),
            to_regprocedure('private.apply_staged_source_import_v1()'),
            to_regprocedure(
                'private.begin_platform_v2_source_import_v1()'
            ),
            to_regprocedure(
                'private.finish_platform_v2_source_import_v1()'
            ),
            (
                select count(*) = 2
                from information_schema.columns
                where table_schema = 'private'
                  and table_name = 'platform_v2_content_nodes'
                  and column_name in ('canonical_source_text', 'source_order')
            ),
            exists (
                select 1
                from information_schema.columns
                where table_schema = 'public'
                  and table_name = 'word_entries'
                  and column_name = 'management_kind'
            )
        """
    )
    (
        import_runs,
        bindings,
        headword_groups,
        content_nodes,
        reconcile_nodes,
        reconcile_source_batch,
        begin_source_import,
        finish_source_import,
        report_atom_columns,
        management_column,
    ) = cursor.fetchone()
    if (
        import_runs is None
        or bindings is None
        or headword_groups is None
        or content_nodes is None
        or reconcile_nodes is None
        or reconcile_source_batch is None
        or begin_source_import is None
        or finish_source_import is None
        or not report_atom_columns
        or not management_column
    ):
        raise RuntimeError(
            "Platform V2 identity/import migrations through 178 are not applied"
        )


def _load_active_bindings(cursor, dictionary_id: str, scheme: str):
    cursor.execute(
        """
        select source_entry_key, word_entry_id::text,
               source_group_key, sense_ordinal,
               content_fingerprint_version, content_fingerprint,
               manifest_checksum
        from private.source_entry_bindings
        where dictionary_id = %s
          and identity_scheme_version = %s
          and binding_state = 'active'
        """,
        (dictionary_id, scheme),
    )
    return {
        row[0]: {
            "word_entry_id": row[1],
            "source_group_key": row[2],
            "sense_ordinal": row[3],
            "content_fingerprint_version": row[4],
            "content_fingerprint": row[5],
            "manifest_checksum": row[6],
        }
        for row in cursor.fetchall()
    }


def _load_source_rows(cursor, dictionary_id: str):
    cursor.execute(
        """
        select id::text, raw
        from public.word_entries
        where dictionary_id = %s
          and management_kind = 'source'
          and source_lifecycle = 'active'
        """,
        (dictionary_id,),
    )
    return {row[0]: row[1] for row in cursor.fetchall()}


def _latest_completed_manifest(cursor, dictionary_id: str, scheme: str) -> str | None:
    cursor.execute(
        """
        select manifest_checksum
        from private.dictionary_import_runs
        where dictionary_id = %s
          and identity_scheme_version = %s
          and status = 'completed'
        order by finished_at desc nulls last, id desc
        limit 1
        """,
        (dictionary_id, scheme),
    )
    run = cursor.fetchone()
    return run[0] if run else None


def _verify_refresh_baseline(
    cursor,
    *,
    refresh_plan: SourceRefreshPlan,
    previous_manifest: str | None,
    dictionary_id: str,
    scheme: str,
    bindings: dict,
    source_rows: dict,
    artifacts_by_key: dict,
) -> None:
    if previous_manifest != refresh_plan.previous_manifest_sha256:
        raise RuntimeError("Source refresh plan previous manifest is not current")

    for key, binding in bindings.items():
        raw = source_rows[binding["word_entry_id"]]
        source = raw.get("_source") or {}
        if (
            binding["manifest_checksum"] != previous_manifest
            or binding["content_fingerprint"] != semantic_content_fingerprint(raw)
            or source.get("identity_scheme_version") != scheme
            or source.get("source_entry_key") != key
            or source.get("source_group_key") != binding["source_group_key"]
            or source.get("sense_ordinal") != binding["sense_ordinal"]
        ):
            raise RuntimeError(f"Source refresh baseline binding or content drift: {key}")

    added = artifacts_by_key.keys() - bindings.keys()
    retired = bindings.keys() - artifacts_by_key.keys()
    moved = {
        key for key in artifacts_by_key.keys() & bindings.keys()
        if (artifacts_by_key[key].source_group_key, artifacts_by_key[key].sense_ordinal)
        != (bindings[key]["source_group_key"], bindings[key]["sense_ordinal"])
    }
    refresh_plan.verify_changes(
        dict.fromkeys(added, "insert-new")
        | dict.fromkeys(retired, "retire")
        | dict.fromkeys(moved, "move")
    )
    if added:
        cursor.execute(
            """
            select source_entry_key
            from private.source_entry_bindings
            where dictionary_id = %s and identity_scheme_version = %s
              and source_entry_key = any(%s::text[])
            limit 1
            """,
            (dictionary_id, scheme, sorted(added)),
        )
        if cursor.fetchone():
            raise RuntimeError("Source refresh cannot reuse a historical source entry key")


def _verify_replayed_source_refresh(
    cursor, *, dictionary_id: str, scheme: str, manifest_sha256: str,
    refresh_plan: SourceRefreshPlan,
) -> None:
    cursor.execute(
        """
        select counts ->> 'approval_sha256'
        from private.dictionary_import_runs
        where dictionary_id = %s and identity_scheme_version = %s
          and manifest_checksum = %s and status = 'completed'
        order by finished_at desc nulls last, id desc
        limit 1
        """,
        (dictionary_id, scheme, manifest_sha256),
    )
    run = cursor.fetchone()
    if not run or run[0] != refresh_plan.approval_sha256:
        raise RuntimeError("Completed source refresh approval checksum differs")

    expected_keys = {
        key for key, decision in refresh_plan.decisions.items() if decision.action == "retire"
    }
    cursor.execute(
        """
        select binding.source_entry_key
        from private.source_entry_bindings binding
        join public.word_entries entry on entry.id = binding.word_entry_id
        where binding.dictionary_id = %s and binding.identity_scheme_version = %s
          and binding.manifest_checksum = %s and binding.binding_state = 'retired'
          and entry.source_lifecycle = 'retired'
        """,
        (dictionary_id, scheme, manifest_sha256),
    )
    if {row[0] for row in cursor.fetchall()} != expected_keys:
        raise RuntimeError("Completed source refresh retirement coverage differs")


def _apply_retirements(cursor, *, dictionary_id, scheme, run_id, manifest_sha256, refresh_plan):
    retired = {
        key: decision.reason
        for key, decision in refresh_plan.decisions.items()
        if decision.action == "retire"
    }
    if not retired:
        return 0
    cursor.execute(
        "select private.retire_bound_source_entries_v1(%s, %s, %s, %s, %s)",
        (dictionary_id, scheme, run_id, manifest_sha256, psycopg2.extras.Json(retired)),
    )
    return cursor.fetchone()[0]


def _write_search_forms(
    cursor, *, dictionary_id, language_code, resolved, previous_rows, rebuild_all,
):
    records = []
    entry_ids = set()
    for _, row, _ in resolved:
        if (
            not rebuild_all
            and explicit_search_forms(row["raw"]) is None
            and explicit_search_forms(previous_rows.get(row["id"], {})) is None
        ):
            continue
        entry_ids.add(row["id"])
        records.extend(
            (language_code, dictionary_id, form, row["id"], row["headword"])
            for form in sorted(source_search_forms(row["raw"]))
        )
    if entry_ids:
        cursor.execute(
            "delete from public.word_forms where dictionary_id = %s "
            "and language_code = %s and word_id = any(%s::uuid[])",
            (dictionary_id, language_code, sorted(entry_ids)),
        )
        psycopg2.extras.execute_values(
            cursor,
            "insert into public.word_forms (language_code, dictionary_id, form, word_id, headword) values %s",
            records,
            page_size=1000,
        )
    return entry_ids


def _completed_manifest_is_noop(
    cursor,
    *,
    dictionary_id: str,
    manifest,
    language_code: str,
    verify_all_forms: bool,
) -> bool:
    cursor.execute(
        """
        select id::text
        from private.dictionary_import_runs
        where dictionary_id = %s
          and identity_scheme_version = %s
          and manifest_checksum = %s
          and status = 'completed'
        order by finished_at desc nulls last
        limit 1
        """,
        (
            dictionary_id,
            manifest.identity_scheme_version,
            manifest.manifest_sha256,
        ),
    )
    completed = cursor.fetchone()
    if completed is None:
        return False

    bindings = _load_active_bindings(
        cursor,
        dictionary_id,
        manifest.identity_scheme_version,
    )
    expected = {
        artifact.source_entry_key: artifact.content_fingerprint
        for artifact in manifest.artifacts
    }
    artifacts_by_key = {
        artifact.source_entry_key: artifact
        for artifact in manifest.artifacts
    }
    if set(bindings) != set(expected):
        raise RuntimeError(
            "Completed manifest exists but active binding coverage differs"
        )

    for source_entry_key, content_fingerprint in expected.items():
        binding = bindings[source_entry_key]
        artifact = artifacts_by_key[source_entry_key]
        if (binding["source_group_key"] != artifact.source_group_key
                or binding["sense_ordinal"] != artifact.sense_ordinal):
            raise RuntimeError("Completed manifest exists but source binding identity drifted")
        if (
            binding["manifest_checksum"] != manifest.manifest_sha256
            or binding["content_fingerprint_version"]
            != artifacts_by_key[source_entry_key].fingerprint_version
            or binding["content_fingerprint"] != content_fingerprint
        ):
            raise RuntimeError(
                "Completed manifest exists but active bindings do not match it"
            )

    word_entry_ids = [
        binding["word_entry_id"]
        for binding in bindings.values()
    ]
    cursor.execute(
        """
        select id::text, raw
        from public.word_entries
        where dictionary_id = %s
          and management_kind = 'source'
          and source_lifecycle = 'active'
        """,
        (dictionary_id,),
    )
    active_rows = {row[0]: row[1] for row in cursor.fetchall()}
    if set(active_rows) != set(word_entry_ids):
        raise RuntimeError(
            "Completed manifest exists but active source rows and bindings "
            "do not have exact coverage"
        )

    for source_entry_key, binding in bindings.items():
        actual_fingerprint = stored_raw_fingerprint(
            active_rows[binding["word_entry_id"]]
        )
        artifact = artifacts_by_key[source_entry_key]
        if actual_fingerprint != artifact_raw_fingerprint(artifact.payload):
            raise RuntimeError(
                "Completed manifest exists but stored source content drifted"
            )

    expected_forms = {}
    for key, artifact in artifacts_by_key.items():
        forms = (
            source_search_forms(artifact.payload) if verify_all_forms
            else explicit_search_forms(artifact.payload)
        )
        if forms is not None:
            expected_forms[bindings[key]["word_entry_id"]] = forms
    if expected_forms:
        cursor.execute(
            """
            select word_id::text, array_agg(form order by form)
            from public.word_forms
            where dictionary_id = %s and language_code = %s and word_id = any(%s::uuid[])
            group by word_id
            """,
            (dictionary_id, language_code, list(expected_forms)),
        )
        actual_forms = dict(cursor.fetchall())
        if any(set(actual_forms.get(key, ())) != forms
               or len(actual_forms.get(key, ())) != len(forms)
               for key, forms in expected_forms.items()):
            return False

    cursor.execute(
        """
        select node.entry_id::text, node.kind, node.source_text_fingerprint,
               node.canonical_source_text, node.source_order,
               node.source_native_key, node.diagnostic_locator,
               parent.source_order, parent.entry_id::text, parent.binding_state
        from private.platform_v2_content_nodes as node
        left join private.platform_v2_content_nodes as parent
          on parent.id = node.parent_content_node_id
        where node.entry_id = any(%s::uuid[])
          and node.binding_state = 'active'
        """,
        (word_entry_ids,),
    )
    actual_nodes: dict[str, list[tuple]] = {}
    for entry_id, *node_shape in cursor.fetchall():
        actual_nodes.setdefault(entry_id, []).append(tuple(node_shape))
    for source_entry_key, artifact in artifacts_by_key.items():
        entry_id = bindings[source_entry_key]["word_entry_id"]
        inputs = platform_v2_content_node_inputs(artifact.payload)
        input_orders = {node["inputKey"]: index
                        for index, node in enumerate(inputs, start=1)}
        expected_nodes = [
            (
                node["kind"],
                node["sourceTextFingerprint"],
                node["sourceText"],
                source_order,
                node.get("sourceNativeKey"),
                node["sourcePath"],
                input_orders.get(node.get("parentInputKey")),
                entry_id if node.get("parentInputKey") else None,
                "active" if node.get("parentInputKey") else None,
            )
            for source_order, node in enumerate(inputs, start=1)
        ]
        actual_entry_nodes = actual_nodes.get(entry_id, [])
        if (
            len(actual_entry_nodes) != len(expected_nodes)
            or set(actual_entry_nodes) != set(expected_nodes)
        ):
            return False
    return True


def _artifact_row(
    artifact: SourceArtifact,
    *,
    word_entry_id: str,
    dictionary_id: str,
    language_code: str,
):
    entry = parse_dictionary_payload(artifact.payload, artifact.path)
    if entry.source_entry_key != artifact.source_entry_key:
        raise ValueError(
            f"{artifact.artifact_path} parsed source identity mismatch"
        )
    return {
        "id": word_entry_id,
        "dictionary_id": dictionary_id,
        "language_code": language_code,
        "headword": entry.headword,
        "meaning_id": entry.meaning_id,
        "part_of_speech": entry.part_of_speech,
        "gender": entry.gender,
        "is_nt2_2000": entry.is_nt2_2000,
        "source_rank": entry.source_rank,
        "raw": entry.raw,
        "normalized_pos_status": (
            entry.normalized_pos_status or "unresolved"
        ),
    }


def _bulk_update_entries(cursor, rows) -> None:
    if not rows:
        return
    psycopg2.extras.execute_values(
        cursor,
        """
        update public.word_entries as target
        set dictionary_id = source.dictionary_id::uuid,
            language_code = source.language_code,
            headword = source.headword,
            meaning_id = source.meaning_id,
            part_of_speech = source.part_of_speech,
            gender = source.gender,
            is_nt2_2000 = source.is_nt2_2000,
            source_rank = source.source_rank::integer,
            raw = source.raw::jsonb,
            management_kind = 'source',
            source_lifecycle = 'active',
            normalized_pos_status = source.normalized_pos_status
        from (values %s) as source (
            id, dictionary_id, language_code, headword, meaning_id,
            part_of_speech, gender, is_nt2_2000, source_rank, raw,
            normalized_pos_status
        )
        where target.id = source.id::uuid
        """,
        [
            (
                row["id"],
                row["dictionary_id"],
                row["language_code"],
                row["headword"],
                row["meaning_id"],
                row["part_of_speech"],
                row["gender"],
                row["is_nt2_2000"],
                row["source_rank"],
                psycopg2.extras.Json(row["raw"]),
                row["normalized_pos_status"],
            )
            for row in rows
        ],
        page_size=500,
    )


def _bulk_insert_entries(cursor, rows) -> None:
    if not rows:
        return
    psycopg2.extras.execute_values(
        cursor,
        """
        insert into public.word_entries (
            id, dictionary_id, language_code, headword, meaning_id,
            part_of_speech, gender, is_nt2_2000, source_rank, raw,
            management_kind, source_lifecycle, normalized_pos_status
        )
        values %s
        """,
        [
            (
                row["id"],
                row["dictionary_id"],
                row["language_code"],
                row["headword"],
                row["meaning_id"],
                row["part_of_speech"],
                row["gender"],
                row["is_nt2_2000"],
                row["source_rank"],
                psycopg2.extras.Json(row["raw"]),
                "source",
                "active",
                row["normalized_pos_status"],
            )
            for row in rows
        ],
        page_size=500,
    )


def import_source_manifest(
    *,
    data_dir: Path | str,
    database_url: str,
    reconciliation_plan: Path | str | None = None,
    source_refresh_plan: Path | str | None = None,
    language_code: str = "nl",
    language_name: str = "Dutch",
    dictionary_slug: str = source_profile_value("catalogKey"),
    dictionary_name: str = source_profile_value("dictionaryName"),
    dictionary_description: Optional[str] = None,
    dictionary_schema_key: str = source_profile_value("schemaKeyV2"),
    dictionary_schema_version: int = 1,
    dictionary_source_provider: str = source_profile_value("sourceProvider"),
    dictionary_source_version: Optional[str] = None,
    list_is_primary: bool = True,
    include_all_in_list: bool = False,
    nt2_slug: str = "nt2-2000",
    nt2_name: str = source_profile_value("coreListName"),
    nt2_description: Optional[str] = "Core 2000 woorden voor NT2",
    actor: str = source_profile_value("importActor"),
    reason: str = "Approved versioned source manifest import",
    refresh_search_documents: bool = False,
    pre_commit: Callable[[object, str, dict[str, str]], None] | None = None,
) -> SourceImportStats:
    started = time.monotonic()
    if reconciliation_plan is not None and source_refresh_plan is not None:
        raise ValueError("First-binding reconciliation and source refresh plans are mutually exclusive")
    manifest = load_source_manifest(data_dir)
    artifacts_by_key = {
        artifact.source_entry_key: artifact for artifact in manifest.artifacts
    }
    content_nodes = {
        key: platform_v2_content_node_inputs(artifact.payload)
        for key, artifact in artifacts_by_key.items()
    }
    has_explicit_forms = any([
        explicit_search_forms(artifact.payload) is not None
        for artifact in manifest.artifacts
    ])
    refresh_plan = None
    if source_refresh_plan is not None:
        refresh_plan = load_source_refresh_plan(
            source_refresh_plan,
            language_code=language_code,
            dictionary_slug=dictionary_slug,
            identity_scheme_version=manifest.identity_scheme_version,
            manifest_sha256=manifest.manifest_sha256,
        )
    # Mixed manifests own the entire form index. Entries without an explicit
    # list use the same derived forms on first import, replay and refresh.
    manage_all_forms = refresh_plan is not None or has_explicit_forms
    stats = SourceImportStats(total_files=len(manifest.artifacts))
    stats.stage_metrics["manifest_seconds"] = time.monotonic() - started
    connection = psycopg2.connect(database_url)

    with connection as conn:
        with conn.cursor() as cursor:
            _verify_source_schema(cursor)
            if manage_all_forms:
                cursor.execute(
                    "select to_regprocedure('private.retire_bound_source_entries_v1(uuid,text,uuid,text,jsonb)')"
                )
                if cursor.fetchone()[0] is None:
                    raise RuntimeError("The source retirement and exact form migration must be applied")
            cursor.execute(
                """
                select id::text
                from public.dictionaries
                where language_code = %s
                  and slug = %s
                for update
                """,
                (language_code, dictionary_slug),
            )
            existing_dictionary = cursor.fetchone()
            previous_manifest = None
            if refresh_plan is not None and existing_dictionary is None:
                raise RuntimeError("Source refresh requires an existing bound dictionary")
            if existing_dictionary is not None:
                previous_manifest = _latest_completed_manifest(
                    cursor, existing_dictionary[0], manifest.identity_scheme_version,
                )
                if _completed_manifest_is_noop(
                    cursor, dictionary_id=existing_dictionary[0], manifest=manifest,
                    language_code=language_code,
                    verify_all_forms=manage_all_forms,
                ):
                    if refresh_plan is not None:
                        if previous_manifest != manifest.manifest_sha256:
                            raise RuntimeError("Source refresh cannot replay a superseded manifest")
                        _verify_replayed_source_refresh(
                            cursor, dictionary_id=existing_dictionary[0],
                            scheme=manifest.identity_scheme_version,
                            manifest_sha256=manifest.manifest_sha256, refresh_plan=refresh_plan,
                        )
                    stats.matched = len(manifest.artifacts)
                    stats.processed = len(manifest.artifacts)
                    stats.no_op = True
                    return stats

            ensure_language(cursor, language_code, language_name)
            ensure_dictionary_schema(
                cursor,
                dictionary_schema_key,
                dictionary_schema_version,
                language_code,
                f"{dictionary_name} entry schema",
                "Runtime registry row for an importer-managed dictionary entry payload.",
                str(data_dir),
            )
            dictionary_id = ensure_dictionary(
                cursor,
                language_code,
                dictionary_slug,
                dictionary_name,
                dictionary_description,
                dictionary_schema_key,
                dictionary_schema_version,
                dictionary_source_provider,
                dictionary_source_version,
            )
            list_id = ensure_word_list(
                cursor,
                language_code,
                nt2_slug,
                nt2_name,
                nt2_description,
                list_is_primary,
            )

            active_bindings = _load_active_bindings(
                cursor,
                dictionary_id,
                manifest.identity_scheme_version,
            )
            source_rows = _load_source_rows(cursor, dictionary_id)
            plan = None
            if refresh_plan is not None:
                if set(source_rows) != {binding["word_entry_id"] for binding in active_bindings.values()}:
                    raise RuntimeError("Active source rows and bindings do not have exact coverage")
                _verify_refresh_baseline(
                    cursor, refresh_plan=refresh_plan, previous_manifest=previous_manifest,
                    dictionary_id=dictionary_id, scheme=manifest.identity_scheme_version,
                    bindings=active_bindings, source_rows=source_rows,
                    artifacts_by_key=artifacts_by_key,
                )
            elif not active_bindings and source_rows:
                if reconciliation_plan is None:
                    raise RuntimeError(
                        "Existing source rows require an approved "
                        "reconciliation plan"
                    )
                plan = load_reconciliation_plan(
                    reconciliation_plan,
                    manifest_sha256=manifest.manifest_sha256,
                    identity_scheme_version=manifest.identity_scheme_version,
                    dictionary_slug=dictionary_slug,
                    source_entry_keys=set(artifacts_by_key),
                )
                if plan.existing_uuid_set_sha256 != _uuid_set_checksum(
                    set(source_rows)
                ):
                    raise RuntimeError(
                        "Existing UUID set changed after reconciliation"
                    )
                planned_existing_ids = {
                    decision.word_entry_id
                    for decision in plan.decisions.values()
                    if decision.action == "bind-existing"
                }
                if planned_existing_ids != set(source_rows):
                    raise RuntimeError(
                        "Reconciliation plan does not account for every "
                        "existing source UUID"
                    )
                for decision in plan.decisions.values():
                    if decision.action != "bind-existing":
                        continue
                    current_raw = source_rows[decision.word_entry_id]
                    if (
                        stored_raw_fingerprint(current_raw)
                        != decision.expected_raw_fingerprint
                    ):
                        raise RuntimeError(
                            f"Stored entry changed after reconciliation: "
                            f"{decision.word_entry_id}"
                        )
            elif active_bindings:
                bound_word_ids = {
                    binding["word_entry_id"]
                    for binding in active_bindings.values()
                }
                if set(source_rows) != bound_word_ids:
                    raise RuntimeError(
                        "Active source rows and bindings do not have exact "
                        "coverage"
                    )
                missing = set(active_bindings) - set(artifacts_by_key)
                added = set(artifacts_by_key) - set(active_bindings)
                if missing or added:
                    raise RuntimeError(
                        "Manifest changes source membership; prepare an "
                        "explicit add/retire reconciliation plan"
                    )
                if reconciliation_plan is not None:
                    raise RuntimeError(
                        "Post-binding reconciliation plans are not implemented"
                    )
                changed_identity_groups = {
                    artifact.source_group_key
                    for artifact in manifest.artifacts
                    if (
                        active_bindings[
                            artifact.source_entry_key
                        ]["source_group_key"]
                        != artifact.source_group_key
                        or active_bindings[
                            artifact.source_entry_key
                        ]["sense_ordinal"]
                        != artifact.sense_ordinal
                    )
                }
                previous_fingerprints_by_group = {}
                for source_entry_key, binding in active_bindings.items():
                    previous_fingerprints_by_group.setdefault(
                        binding["source_group_key"],
                        {},
                    ).setdefault(
                        _ordinal_independent_fingerprint(
                            source_rows[binding["word_entry_id"]]
                        ),
                        set(),
                    ).add(source_entry_key)
                moved_fingerprint_groups = {
                    artifact.source_group_key
                    for artifact in manifest.artifacts
                    if (
                        _ordinal_independent_fingerprint(artifact.payload)
                        != _ordinal_independent_fingerprint(
                            source_rows[
                                active_bindings[
                                    artifact.source_entry_key
                                ]["word_entry_id"]
                            ]
                        )
                        and previous_fingerprints_by_group.get(
                            artifact.source_group_key,
                            {},
                        ).get(
                            _ordinal_independent_fingerprint(artifact.payload),
                            set(),
                        )
                        - {artifact.source_entry_key}
                    )
                }
                if changed_identity_groups:
                    raise RuntimeError(
                        "Source group identity changed for "
                        f"{len(changed_identity_groups)} source group(s); "
                        "prepare an approved group-atomic reconciliation plan"
                    )
                if moved_fingerprint_groups:
                    raise RuntimeError(
                        "Semantic fingerprints moved between ordinal source "
                        f"keys in {len(moved_fingerprint_groups)} source "
                        "group(s); prepare an approved group-atomic "
                        "reconciliation plan"
                    )
            elif reconciliation_plan is not None:
                raise RuntimeError(
                    "Reconciliation plan supplied for an empty dictionary"
                )
            elif existing_dictionary is not None:
                cursor.execute(
                    "select 1 from private.source_entry_bindings where dictionary_id = %s limit 1",
                    (dictionary_id,),
                )
                if cursor.fetchone() or previous_manifest is not None:
                    raise RuntimeError(
                        "A previously bound dictionary requires an approved source refresh plan"
                    )

            cursor.execute(
                """
                insert into private.dictionary_import_runs (
                    dictionary_id,
                    identity_scheme_version,
                    artifact_format_version,
                    manifest_checksum,
                    input_checksum,
                    source_record_count,
                    artifact_count,
                    status,
                    actor,
                    reason
                )
                values (%s,%s,%s,%s,%s,%s,%s,'running',%s,%s)
                returning id::text
                """,
                (
                    dictionary_id,
                    manifest.identity_scheme_version,
                    manifest.artifact_format_version,
                    manifest.manifest_sha256,
                    manifest.input_sha256,
                    manifest.source_record_count,
                    len(manifest.artifacts),
                    actor,
                    reason,
                ),
            )
            run_id = cursor.fetchone()[0]
            stats.run_id = run_id

            if refresh_plan is not None:
                stats.retired = _apply_retirements(
                    cursor, dictionary_id=dictionary_id, scheme=manifest.identity_scheme_version,
                    run_id=run_id, manifest_sha256=manifest.manifest_sha256,
                    refresh_plan=refresh_plan,
                )
            updates = []
            inserts = []
            resolved = []
            for artifact in manifest.artifacts:
                if plan is not None:
                    decision = plan.decisions[artifact.source_entry_key]
                    if decision.action == "bind-existing":
                        word_entry_id = decision.word_entry_id
                        stats.matched += 1
                        if (
                            stored_raw_fingerprint(
                                source_rows[word_entry_id]
                            )
                            != artifact_raw_fingerprint(artifact.payload)
                        ):
                            stats.changed += 1
                        target = updates
                    else:
                        word_entry_id = str(uuid4())
                        stats.inserted += 1
                        target = inserts
                    decision_payload = {
                        "action": decision.action,
                        "method": decision.method,
                        "reason": decision.reason,
                    }
                elif artifact.source_entry_key in active_bindings:
                    binding = active_bindings[artifact.source_entry_key]
                    word_entry_id = binding["word_entry_id"]
                    stats.matched += 1
                    if (
                        stored_raw_fingerprint(source_rows[word_entry_id])
                        != artifact_raw_fingerprint(artifact.payload)
                    ):
                        stats.changed += 1
                    target = updates
                    decision_payload = {
                        "action": "bind-existing",
                        "method": "existing-source-binding",
                        "reason": "Resolved through active versioned binding.",
                    }
                elif refresh_plan is not None:
                    word_entry_id = str(uuid4())
                    stats.inserted += 1
                    target = inserts
                    decision_payload = {}
                else:
                    word_entry_id = str(uuid4())
                    stats.inserted += 1
                    target = inserts
                    decision_payload = {
                        "action": "insert-new",
                        "method": "empty-dictionary-initial-import",
                        "reason": "Target dictionary contained no source rows.",
                    }

                if refresh_plan is not None:
                    decision = refresh_plan.decisions.get(artifact.source_entry_key)
                    if decision is not None:
                        decision_payload = {
                            "action": decision.action,
                            "method": "approved-source-refresh",
                            "reason": decision.reason,
                        }

                row = _artifact_row(
                    artifact,
                    word_entry_id=word_entry_id,
                    dictionary_id=dictionary_id,
                    language_code=language_code,
                )
                if plan is not None or source_rows.get(word_entry_id) != row["raw"]:
                    target.append(row)
                resolved.append(
                    (artifact, row, decision_payload)
                )

            write_started = time.monotonic()
            _bulk_update_entries(cursor, updates)
            _bulk_insert_entries(cursor, inserts)
            stats.stage_metrics["word_write_seconds"] = (
                time.monotonic() - write_started
            )
            stats.stage_metrics["word_rows_written"] = len(updates) + len(inserts)

            source_batches = [
                {
                    "dictionary_id": dictionary_id,
                    "identity_scheme_version": artifact.identity_scheme_version,
                    "source_entry_key": artifact.source_entry_key,
                    "source_group_key": artifact.source_group_key,
                    "sense_ordinal": artifact.sense_ordinal,
                    "word_entry_id": row["id"],
                    "run_id": run_id,
                    "manifest_checksum": manifest.manifest_sha256,
                    "content_fingerprint_version": artifact.fingerprint_version,
                    "content_fingerprint": artifact.content_fingerprint,
                    "identity_evidence": artifact.payload["_source"].get(
                        "identity_evidence", {}
                    )
                    | {
                        "source_index": artifact.source_index,
                        "pos_evidence": artifact.payload["_source"].get(
                            "pos_evidence", {}
                        ),
                    },
                    "reconciliation_decision": decision_payload,
                    "nodes": content_nodes[artifact.source_entry_key],
                }
                for artifact, row, decision_payload in resolved
            ]
            stats.stage_metrics.update(apply_staged_content(cursor, source_batches))

            nt2_rows = [
                (list_id, row["id"], artifact.source_index)
                for artifact, row, _ in resolved
                if include_all_in_list or row["is_nt2_2000"]
            ]
            nt2_word_ids = [word_id for _, word_id, _ in nt2_rows]
            cursor.execute(
                """
                select item.word_id::text
                from public.word_list_items as item
                join public.word_entries as entry
                  on entry.id = item.word_id
                where item.list_id = %s
                  and entry.dictionary_id = %s
                  and entry.management_kind = 'source'
                """,
                (list_id, dictionary_id),
            )
            existing_nt2_ids = {row[0] for row in cursor.fetchall()}
            expected_nt2_ids = set(nt2_word_ids)
            stats.nt2_skipped = len(existing_nt2_ids & expected_nt2_ids)
            stats.nt2_linked = len(expected_nt2_ids - existing_nt2_ids)
            cursor.execute(
                """
                delete from public.word_list_items as item
                using public.word_entries as entry
                where item.list_id = %s
                  and entry.id = item.word_id
                  and entry.dictionary_id = %s
                  and entry.management_kind = 'source'
                  and not (entry.id = any(%s::uuid[]))
                """,
                (list_id, dictionary_id, nt2_word_ids),
            )
            if nt2_rows:
                psycopg2.extras.execute_values(
                    cursor,
                    """
                    insert into public.word_list_items (
                        list_id,
                        word_id,
                        rank
                    )
                    values %s
                    on conflict (list_id, word_id) do update
                    set rank = excluded.rank
                    """,
                    nt2_rows,
                    page_size=500,
                )

            search_entry_ids = _write_search_forms(
                cursor, dictionary_id=dictionary_id, language_code=language_code,
                resolved=resolved, previous_rows=source_rows, rebuild_all=manage_all_forms,
            )
            if refresh_search_documents or refresh_plan is not None:
                search_entry_ids.update(row["id"] for _, row, _ in resolved)
            if search_entry_ids:
                refresh_dictionary_search_documents(
                    cursor, search_entry_ids,
                )

            stats.processed = len(manifest.artifacts)
            counts = {
                "matched": stats.matched,
                "new": stats.inserted,
                "changed": stats.changed,
                "retired": stats.retired,
                "ambiguous": stats.ambiguous,
                "rejected": stats.rejected,
            }
            if refresh_plan is not None:
                counts["approval_sha256"] = refresh_plan.approval_sha256

            cursor.execute(
                """
                update private.dictionary_import_runs
                set status = 'completed',
                    counts = %s,
                    finished_at = now()
                where id = %s
                """,
                (
                    psycopg2.extras.Json(counts),
                    run_id,
                ),
            )

            if pre_commit is not None:
                pre_commit(cursor, dictionary_id, {
                    artifact.source_entry_key: row["id"] for artifact, row, _ in resolved
                })

        commit_started = time.monotonic()
        conn.commit()
        stats.stage_metrics["commit_seconds"] = time.monotonic() - commit_started
    return stats
