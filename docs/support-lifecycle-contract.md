# Support lifecycle API contract

This contract extends the existing owner-authorized support API without
changing its routes or the existing request UUIDs. The production database and
the Admin client must be qualified against the exact selected application and
managed migration before any rollout.

## Request state and retention

`status` is one of `new`, `in_progress`, `waiting_for_reply`, `parked`, or
`closed`. Waiting requires `waiting_for_actor` (`owner`, `editor`, `developer`,
or `user`) and `waiting_for_question`; leaving that state clears both fields.
The agent asks the owner in the request chat and records a waiting state only
when the answer blocks further work. The wider role values remain valid for
older records and API callers. Only closed requests may have `archived_at`. Archiving and unarchiving do not
change status or `expires_at`.

New requests expire 365 days after creation. The migration extends only rows
whose old `expires_at` is still in the future, to at least `created_at + 365
days`; already-expired rows remain expired. `expires_at` is persisted at
submission. Reads require `expires_at > now()`. Expiry hides and blocks reads;
it is not physical deletion. The separate cleanup deletes attachment bytes by
the private Storage API, verifies absence, then removes database rows. Backup
copies have independent retention and are not covered by this application
expiry.

## Read routes

- `GET /api/admin/support-requests?status=&account=&attachment=&q=&page=` keeps
  `{items, hasNext, newCount}` and the existing item fields and snake_case, and
  includes the requested `page`. The optional `q` matches the full description
  as a case-insensitive literal substring, a full UUID, or the `SUP-XXXXXXXX`
  display number. A bare eight-digit hex value matches the number or text.
  Search combines with existing filters before pagination. `newCount` still
  counts all new, unarchived, unexpired requests.
- `archived=false` (default) returns open queue rows; `archived=true` returns
  archived rows; `archived=all` returns both.
- Each item adds `archived_at`, `expires_at`, `expires_in_days`,
  `waiting_for_actor`, `waiting_for_question`, `candidate_id`, and
  `candidate_revision`.
- `GET /api/admin/support-requests/:id` keeps `{item, attachments}` and adds
  `events` plus the current `candidate` (or `null`).
- The candidate object uses `id`, `revision`, `state`, `summary`, `commit_sha`,
  `code_url`, `pr_url`, `issue_url`, `test_evidence`, `decision`, and
  `decided_at`.
- Attachment URLs remain same-origin, owner-authorized, no-store reads and
  reject expired parent rows.

`expires_in_days` is `ceil(max(0, expires_at - now) / 86400 seconds)`.
Events are ordered by `created_at, id` and include only material milestones.
Each event is `{id, kind, actor_role, actor_label, created_at, payload}`.
The actor role and label are derived from the verified admin session; this
owner-only endpoint never trusts a caller-supplied actor identity. Other source
roles may appear inside a quoted event payload, but do not change its author.
Payload keys are fixed per kind: `status_changed` uses `{from, to, note?}`;
`waiting_changed` uses `{actor, question}`; `archived` uses
`{archived, archived_at}`; `candidate_revision_created` uses
`{candidate_id, revision, state, summary, commit_sha, code_url, pr_url,
issue_url, test_evidence}`; decision events use
`{candidate_id, revision, decision}`; `quote_selected` uses `{quote, source}`;
`evidence_added` uses `{label, result, url?}`; and `link_added` uses
`{label, url}`.

## Conversation retries

`POST /api/admin/support-requests/:id/runs` binds the idempotency key to the
request, verified owner and space-trimmed message. An exact retry returns the
original run with HTTP 202. Changing the owner or message returns HTTP 409
with `idempotency_conflict` and creates no conversation or audit row.

The editor allows 4,000 UTF-16 code units. The endpoint accepts up to 24 KiB
of serialized JSON to accommodate escapes. The database allows 4,000 characters
for owner messages and 12,000 for agent replies. Only conversation events
with exactly `run_id` and `text` can exceed 16,000 bytes. Their byte budgets
include the UUID, JSON framing and up to six bytes per escaped character.

## Mutations

`PATCH /api/admin/support-requests/:id` remains same-origin and owner-authorized.
It accepts the existing `{status, issueUrl}` and the following additive fields:

- `archived: boolean`
- `statusNote?: string` (bounded to 1200 characters and stored on the status
  milestone, including when leaving `waiting_for_reply`)
- `waitingFor: null | {actor, question}`
- `candidateRevision: {expectedRevision, state, summary, commitSha, codeUrl,
  prUrl, issueUrl, testEvidence}`
- `candidateDecision: {candidateId, revision, decision: "accept" | "reject"}`

`expectedRevision` is the current revision integer, or `null` when no candidate
exists. Every candidate revision creates an immutable row with a new UUID and
monotonic revision. A `ready` candidate requires a full commit SHA, at least one
GitHub code/PR/issue link, and test evidence. A decision is accepted only for
the current ready candidate with the exact ID and revision. Stale decisions
return `409 stale_candidate`. A decision records the owner's choice; it never
starts or authorizes a production deployment.

`POST /api/admin/support-requests/:id/events` accepts
`{kind, payload}` and appends one selected, bounded
`quote_selected`, `evidence_added`, or `link_added` event. Supported payloads
are allowlisted; the server records the actor and time. No content is sent to
Telegram, push, hooks, GitHub, or another external system by these APIs.
The Admin note action uses `quote_selected` with `{source: "owner_note", quote}`.
The existing event API saves that entry to the request history and audit
without changing request status or starting an agent run.

State, archive, candidate revision/decision, timeline event and admin audit
write in one database transaction per mutation. The legacy
`update_support_request_v1` RPC remains available and delegates to the new
transactional implementation for compatibility.
