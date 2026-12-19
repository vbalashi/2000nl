"""Approval for changes to a previously bound source manifest."""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import re


@dataclass(frozen=True)
class RefreshDecision:
    action: str
    reason: str


@dataclass(frozen=True)
class SourceRefreshPlan:
    previous_manifest_sha256: str
    decisions: dict[str, RefreshDecision]
    approval_sha256: str

    def verify_changes(self, changes: dict[str, str]) -> None:
        approved = {key: decision.action for key, decision in self.decisions.items()}
        if approved != changes:
            missing = len(changes.keys() - approved.keys())
            extra = len(approved.keys() - changes.keys())
            different = sum(approved[key] != changes[key]
                            for key in approved.keys() & changes.keys())
            raise RuntimeError(
                "Source refresh plan does not match detected changes "
                f"(missing {missing}, extra {extra}, different action {different})"
            )


def load_source_refresh_plan(
    path: Path | str,
    *,
    language_code: str,
    dictionary_slug: str,
    identity_scheme_version: str,
    manifest_sha256: str,
) -> SourceRefreshPlan:
    plan_bytes = Path(path).read_bytes()
    payload = json.loads(plan_bytes)
    if not isinstance(payload, dict) or payload.get("format_version") != "source-refresh-plan-v1":
        raise ValueError("unsupported source refresh plan format")
    for field, expected in {
        "language_code": language_code,
        "dictionary_slug": dictionary_slug,
        "identity_scheme_version": identity_scheme_version,
        "manifest_sha256": manifest_sha256,
    }.items():
        if payload.get(field) != expected:
            raise ValueError(f"source refresh plan {field} mismatch")
    previous = payload.get("previous_manifest_sha256")
    if not isinstance(previous, str) or re.fullmatch(r"[a-f0-9]{64}", previous) is None:
        raise ValueError("source refresh plan requires a previous manifest checksum")
    if previous == manifest_sha256:
        raise ValueError("source refresh plan requires two distinct manifests")

    raw_decisions = payload.get("decisions")
    if not isinstance(raw_decisions, list):
        raise ValueError("source refresh plan requires a decisions array")
    decisions = {}
    for item in raw_decisions:
        if not isinstance(item, dict):
            raise ValueError("source refresh decisions must be objects")
        key = item.get("source_entry_key")
        action = item.get("action")
        reason = item.get("reason")
        if not isinstance(key, str) or not key.strip():
            raise ValueError("source refresh decision requires a source entry key")
        if key in decisions:
            raise ValueError(f"duplicate source refresh decision: {key}")
        if action not in ("insert-new", "retire", "move"):
            raise ValueError(f"unsupported source refresh action: {action}")
        if not isinstance(reason, str) or not reason.strip():
            raise ValueError(f"{key} is missing an approval reason")
        decisions[key] = RefreshDecision(action, reason.strip())
    return SourceRefreshPlan(previous, decisions, hashlib.sha256(plan_bytes).hexdigest())
