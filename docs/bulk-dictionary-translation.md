# Operator-controlled bulk dictionary translation

This feature is default-off. A bulk run uses the ordinary translation job
identity, lease heartbeat, part checkpoint, coverage validation and publication
path. No dictionary data, credentials or provider prompts are bundled.

A run is created paused with an explicit dictionary, target languages, provider
a manifest SHA-256, and 10–20 bulk leases. Registration is allowed only while paused. Each candidate
is re-read, its full translation identity is calculated by the running app, and
its source row and cached update timestamp are checked again atomically in the
database. The manifest contains identifiers and revisions, not source text.
Only already-ready but stale cache slots are in scope. Other or already-active
jobs are skipped. The registration tool accepts at most 500 manifest records per
call; the database caps queued or running bulk jobs at 1,000. This bounds the
background queue seen by ordinary workers. The exact manifest bytes are checked
before any registration.

The database arbitrates claims under the same advisory lock as the ordinary
worker. Bulk jobs are excluded from the ordinary background lane, including
while paused. If a learner requests one, its priority can be promoted and the
ordinary worker may claim it. Bulk work has its own global cap and leaves the
ordinary worker's two slots available. A finished run no longer changes ordinary
job handling. Completion rejects a bulk result if source or cache changed since
registration. Checkpoints, lease loss, retries and source updates use the
existing translation machinery.

The bulk worker is a separate, explicitly started process. When a registered
chunk drains, the worker pauses the run before the next chunk is registered. It
stops making new
claims and requests a database pause on SIGTERM, loss of a safety check, or three
failed/lost jobs; already claimed work drains under the usual lease fence. The
worker checks app deep health, foreground queue delay and database-volume free
space at least once every five seconds while claiming. A foreground ready-to-run job waiting 30 seconds stops
new bulk claims. A DB outage may prevent confirming a pause; the process reports
an error, and operators must check the run state before starting any replacement.
There is no automatic production start or automatic concurrency increase.

Operator environment must include the same server-only provider, prompt,
dictionary/audio, Supabase settings and source revision as the installed app.
The worker additionally requires `DICTIONARY_BULK_RUN_ID`,
`DICTIONARY_BULK_CONCURRENCY`, `DICTIONARY_BULK_HEALTH_URL` and an absolute
`DICTIONARY_BULK_DATA_PATH` on the database filesystem. The data-path mount
should be an empty read-only sentinel directory, not the database directory.
The default minimum free space is 5 GiB; `DICTIONARY_BULK_MIN_FREE_BYTES` may
set another threshold, but never below 2 GiB. Registration requires `DICTIONARY_BULK_RUN_ID`, `DICTIONARY_BULK_DICTIONARY_ID`, an approved
private manifest file and its SHA-256, with a starting offset and a chunk size
no larger than 500. The supervisor uses an exclusive OS lock and a private,
manifest-bound checkpoint directory to resume complete chunks after interruption.
The lock is local to that directory, not global to a database run. An operator
must use one fixed shared checkpoint directory for a run and prevent alternate
directories or hosts from starting another supervisor for the same run. Managed
host admission must enforce this before the held contract is released.
The build places the one-shot tools in the app image, but does not run them. The operator owns target identity,
image/prompt pins, health monitoring, private manifest storage and recovery.

This mechanism is not by itself a managed production release procedure. A
managed deployment must use its own retaining migration, exact checksums,
readiness gates, staging qualification and explicit launch authorization.
