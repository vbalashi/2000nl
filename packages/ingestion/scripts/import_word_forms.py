from __future__ import annotations

import argparse
import logging
import os
import sys
from pathlib import Path
from typing import Dict, List, Tuple

import psycopg2
import psycopg2.extras

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from importer.source_profile import source_profile_value
from importer.db import refresh_dictionary_search_documents
from importer.source_manifest import load_source_manifest
from importer.word_forms import source_search_forms


DEFAULT_DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/dictionary"
DEFAULT_DATA_DIR = Path(__file__).resolve().parents[1] / "data" / "words_content"


def collect_source_forms(
    data_dir: Path,
) -> Tuple[str, str, Dict[str, Tuple[str, List[str]]]]:
    """
    Return versioned source-entry keys mapped to their headword and forms.

    Unlike the legacy natural key, a source-entry key keeps homographs and
    restored senses separate even when their headword and meaning number are
    identical.
    """
    manifest = load_source_manifest(data_dir)
    output: Dict[str, Tuple[str, List[str]]] = {}
    for artifact in manifest.artifacts:
        headword = artifact.payload.get("headword")
        if not isinstance(headword, str) or not headword.strip():
            raise ValueError(
                f"{artifact.source_entry_key} is missing a valid headword"
            )
        output[artifact.source_entry_key] = (
            headword,
            sorted(source_search_forms(artifact.payload)),
        )
    return (
        manifest.identity_scheme_version,
        manifest.manifest_sha256,
        output,
    )


def load_source_binding_ids(
    cursor,
    dictionary_id: str,
    identity_scheme_version: str,
    manifest_checksum: str,
) -> Dict[str, str]:
    cursor.execute(
        """
        select source_entry_key, word_entry_id::text, manifest_checksum
        from private.source_entry_bindings
        where dictionary_id = %s
          and identity_scheme_version = %s
          and binding_state = 'active'
        """,
        (dictionary_id, identity_scheme_version),
    )
    rows = cursor.fetchall()
    mismatched = [
        source_key
        for source_key, _, binding_manifest_checksum in rows
        if binding_manifest_checksum != manifest_checksum
    ]
    if mismatched:
        raise RuntimeError(
            f"{len(mismatched)} active source bindings belong to a "
            "different manifest; import entries before rebuilding forms"
        )
    return {source_key: word_id for source_key, word_id, _ in rows}


def validate_source_binding_coverage(
    forms_by_source_key: Dict[str, Tuple[str, List[str]]],
    source_key_to_id: Dict[str, str],
) -> None:
    artifact_keys = set(forms_by_source_key)
    binding_keys = set(source_key_to_id)
    missing = artifact_keys - binding_keys
    extra = binding_keys - artifact_keys
    if missing or extra:
        raise RuntimeError(
            "Source form import requires exact active-binding coverage "
            f"(missing {len(missing)}, extra {len(extra)})"
        )


def insert_source_forms(
    connection,
    language_code: str,
    dictionary_id: str,
    source_key_to_id: Dict[str, str],
    forms_by_source_key: Dict[str, Tuple[str, List[str]]],
    refresh_search_documents_after_import: bool,
) -> Tuple[int, int]:
    validate_source_binding_coverage(forms_by_source_key, source_key_to_id)

    records = []
    touched_word_ids = set()
    for source_key, (headword, forms) in forms_by_source_key.items():
        word_id = source_key_to_id[source_key]
        touched_word_ids.add(word_id)
        records.extend(
            (language_code, dictionary_id, form, word_id, headword)
            for form in forms
        )

    with connection.cursor() as cursor:
        cursor.execute(
            "delete from word_forms where language_code = %s and dictionary_id = %s",
            (language_code, dictionary_id),
        )
        if records:
            psycopg2.extras.execute_values(
                cursor,
                """
                insert into word_forms (
                    language_code, dictionary_id, form, word_id, headword
                )
                values %s
                """,
                records,
                page_size=1000,
            )
        refreshed = 0
        if refresh_search_documents_after_import:
            refreshed = refresh_dictionary_search_documents(
                cursor,
                touched_word_ids,
            )
    return len(records), refreshed


def main() -> None:
    parser = argparse.ArgumentParser(description="Build word form lookup table from dictionary JSON files.")
    parser.add_argument(
        "--data-dir",
        "-d",
        default=DEFAULT_DATA_DIR,
        help="Path to directory with dictionary JSON entries (default: data/words_content).",
    )
    parser.add_argument(
        "--database-url",
        "-u",
        default=os.environ.get("DATABASE_URL", DEFAULT_DATABASE_URL),
        help="Postgres connection string (env DATABASE_URL can override).",
    )
    parser.add_argument(
        "--language",
        "-l",
        default="nl",
        help="Language code for the imported entries.",
    )
    parser.add_argument(
        "--dictionary-slug",
        default=source_profile_value("catalogKey"),
        help="Slug of the dictionary whose entries should receive word forms.",
    )
    parser.add_argument(
        "--refresh-search-documents",
        action="store_true",
        help="Refresh dictionary_search_documents after importing forms. For full imports, prefer a controlled backfill job.",
    )
    args = parser.parse_args()
    data_dir = Path(args.data_dir)

    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

    if not data_dir.exists():
        parser.error(f"{data_dir} does not exist")

    has_manifest = (
        (data_dir / "_manifest.jsonl").is_file()
        and (data_dir / "_manifest.summary.json").is_file()
    )
    if not has_manifest:
        parser.error(
            f"{data_dir} has no versioned source manifest"
        )

    logging.info("Connecting to database ...")
    connection = psycopg2.connect(args.database_url)

    with connection:
        with connection.cursor() as cursor:
            cursor.execute(
                """
                select id::text
                from dictionaries
                where language_code = %s and slug = %s
                for update
                """,
                (args.language, args.dictionary_slug),
            )
            row = cursor.fetchone()
            if row is None:
                raise RuntimeError(
                    "Import the source manifest before rebuilding forms"
                )
            dictionary_id = row[0]
            (
                identity_scheme,
                manifest_checksum,
                forms_by_source_key,
            ) = collect_source_forms(data_dir)
            source_bindings = load_source_binding_ids(
                cursor,
                dictionary_id,
                identity_scheme,
                manifest_checksum,
            )
        logging.info(
            "Found %d versioned source entries with forms.",
            len(forms_by_source_key),
        )
        inserted, refreshed = insert_source_forms(
            connection,
            args.language,
            dictionary_id,
            source_bindings,
            forms_by_source_key,
            args.refresh_search_documents,
        )
        skipped = 0

    logging.info(
        "Inserted %d word-form rows (%d headwords missing in DB); refreshed %d search documents.",
        inserted,
        skipped,
        refreshed,
    )


if __name__ == "__main__":
    main()
