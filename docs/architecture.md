# How it fits together

**The application** brings together your word library, collections, dictionary
lookup and practice sessions.

**The database** stores entries, accounts, access permissions and learning
progress. It also decides when a card should return for review. Supabase provides
account sign-in and live updates alongside PostgreSQL.

**Dictionary data is separate.** Open formats describe words, meanings, examples
and language-specific fields. You can supply compatible content without using
the maintainers' full dictionaries or private translation prompts.

**Optional services** provide AI translation and spoken audio. Their credentials
and private resources stay on the server.

For standalone idioms, point `DICTIONARY_IDIOMS_FILE` on the application server
and translation worker at the same inventory. Restart both after replacing it.
Each binding maps a source meaning key to the lowercase SHA-256 fingerprint
of the normalized translation source. Only a matching single-meaning entry
with a definition requests an idiom rendering of its headword. The provider
may include a literal reading alongside the natural translation. Without the
inventory, only embedded idioms request that reading.

A portable v3 file can serve multiple languages and identity schemes together.
The following example uses synthetic keys and fingerprints.

```json
{
  "schemaVersion": 3,
  "purpose": "idioms",
  "inventories": [
    {
      "language": "nl",
      "identitySchemeVersion": "sample-v1",
      "entries": { "meaning-1": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
    },
    {
      "language": "en",
      "identitySchemeVersion": "sample-v1",
      "entries": { "meaning-1": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }
    }
  ]
}
```

Include at least one inventory. Each pair of language and scheme must be
unique. Dictionaries sharing a pair must coordinate keys and supply one
combined map. A duplicate pair or malformed inventory invalidates the whole
file. Match `language_code`, `raw._source.identity_scheme_version` and
`raw._source.source_entry_key` exactly. Portable lookups never fall back to
a local row ID or another inventory. Explicitly user-owned entries are excluded.

Single-inventory v2 files remain supported. To migrate, keep the same purpose
and move `language`, `identitySchemeVersion` and `entries` into one element of
`inventories`. With unchanged bindings, this preserves translation request
identities. Legacy flat maps keyed by database entry IDs only work on the
original installation. `DICTIONARY_RECALL_FILE` accepts the same portable
formats in a separate file with purpose `recall` and the fingerprint of the
reviewed headword and definition.

The [provider safety contract](provider-safety.md) describes shared generation
admission, recoverable text leases, TTS deduplication and storage limits.

**Connected applications** can offer other ways to encounter and save words.
AudioFilms focuses on listening and shadowing; Pontix focuses on browser
translation. 2000nl is intended to keep vocabulary and learning progress together
as these connections develop.

## Learner configuration

[Access policy](access-policy.md) describes optional plans, daily exercise
accounting and independent guest collection controls.

[Registration defaults and live feature flags](learner-configuration.md) describe
how a new account receives its initial languages and preferences, and how
operators publish or disable optional behavior after deployment.

## Active training selection

Account learning preferences and the saved active scope are defaults for setup.
Their background reads continue to reconcile after account/collection hints and
reconnects. A successful Start or validated resume creates an owned copy of the
run selection through `useTrainingRunSelection`: language, exercise family,
scenario, directions, filter, material identity, mixing ratio and session size.
All exercise families use this ownership rule. Selection consumers use that
snapshot until an explicit replacement or authoritative takeover releases it;
catalog hydration cannot issue an implicit replacement command. Fresh defaults
remain available for subsequent setup rather than being discarded during a run.

This snapshot does not freeze learning progress, server plan revisions, material
access or authority checks. Those remain live. Theme, audio and translation
preferences also continue to update independently. A selected visible card must
have a current-card target before requesting display authority; missing target
context is a recoverable failure, never a pending request that cannot start.


The [session lifecycle contract](training-session-lifecycle.md) records the shared
owner/adapter seam, transition matrix, characterization tests and migration gates.
It distinguishes the intended common controller from current family differences.


## Manual knowledge during training

Ordinary word recall has one manual Known mark per meaning and direction.
The single Mark as known action opens a local two-direction draft: the current
direction is selected and its sibling preserves its actual state. Next saves the
choice and consumes the current session member atomically; Go back writes nothing.
Manual knowledge never manufactures a review grade or resets prior memory data.
The [directional knowledge contract](ui/training-known-directions.md) describes
retry ownership, the accepted interface and compatibility with previous meaning
exclusions. Managed conversion and deployment retain their separate release gate.

Independent idiom and sentence-translation exercises use their own Known marks,
never the parent meaning's marks. Idioms offer direct and reverse choices; a
sentence translation offers recall only. The choice is a local draft until Next.
The server compares the saved mark revision, applies the selected directions and
consumes the current exercise member in one transaction. A retry uses the same
request identity and cannot grade or consume the member again. Individual marks
can be returned to learning from the meaning's Library progress panel.

In Library → Words, Select addresses explicit articles or all articles in
the current filter with exclusions. The server resolves accessible meanings
inside that selection and deduplicates linked learning records. A preview
accepts up to 200 explicit selections or exclusions and covers at most 2,500
articles and 5,000 meanings. Both directions start selected. A learner can
choose either one before confirming. Marking skips mastered directions.
Removing marks clears only manual decisions. Neither action grades a card,
changes FSRS memory or advances an active exercise.

A preview expires after ten minutes. Confirmation rechecks membership, access
and the selected directions in one transaction. If a response is lost, the
client checks the original operation before retrying. The server keeps a
receipt for 24 hours. Undo works against the original changes and skips later
decisions or protected cards, even when the current filter has changed.

## Meaning card spacing

Decision: [ADR-0001](adr/0001-meaning-direction-spacing.md).

Ordinary meaning sessions choose from the eligible candidate pool before applying
session size. Opposite directions of one meaning (`entry_id`) have at least three
intervening cards whenever a candidate outside that recent history is available.
The planner prefers the normal new/review rhythm, but can select from the other
category to avoid a nearby sibling. If all remaining candidates conflict, it uses the least
recent meaning instead of shortening the session. Different meanings of the same
headword remain independent.

The resulting order is stored with session membership and survives resume. A
replan after an external learning action includes the last three consumed members
when ordering its remainder. Candidates displaced beyond the session boundary
remain eligible with unchanged due times and memory state; ordering never creates
review grades or a next-day deferral. This applies to ordinary meaning training;
idiom and translation exercise queues retain their existing policies.

The public migration is for application installations. Applying the equivalent
change to the managed service requires its private forward-migration and release
process.

## Training diagnostics

Training emits bounded, content-free diagnostic events to authenticated,
same-origin `/api/diagnostics/training`. The server derives an HMAC account
pseudonym; clients cannot select an account identity. The endpoint logs validated
JSON and never writes learning state or diagnostic rows to Postgres.

`apps/ui/lib/diagnostics` owns the contract, foreground/online stall clock,
renderer observation, delivery and server request/RPC correlation. Ten foreground
online seconds without a ready card produces one stall event. Background/offline
time is excluded. User transitions and visible renderer loads are distinct;
`displayId` associates requests occurring during a visible load, while request IDs
and explicit transition IDs supply exact request correlation. Speculative reads
can share display context and must not be mistaken for causal proof.

The client queue, payload, authentication work, ingestion rate and per-request RPC
logging are bounded; diagnostic delivery is best effort and cannot block a card
request. Local memory is discarded on account changes/unmount. No card text,
email, URL parameters, tokens, request bodies or raw errors enter this channel.
Operators own log retention and alerting outside the application database.

### Runtime collection policy

Collection is off unless `TRAINING_DIAGNOSTICS_POLICY_PATH` names a readable,
valid operator-owned JSON file. Mount its **directory** read-only into every UI
replica (atomic replacement of a single-file bind mount can retain the old inode).
Do not serve or commit the live file: account UUID selectors are private.

The file contains `enabled`, `successSampleRate` (0–1), optional `detailedUntil`
for an explicit global investigation and `users` mapping account UUIDs to ISO UTC
expiry times. Ordinary operation uses `enabled: true`, `successSampleRate: 0.01`
and an empty `users` object. Failures and stalls are retained; successful events
are sampled consistently by load/request identity. Detailed grants are bounded to
24 hours and checked on every policy resolution, including cached configurations.

Operators can use `apps/ui/scripts/training-diagnostics-policy.mjs FILE baseline`,
`... FILE detail USER_UUID 30`, `... FILE detail all 15`, `... FILE off`, or
`... FILE status`. Baseline clears all detailed grants. Updates are atomic and
files are created mode 0600; provision the mounted directory with suitable ownership
for both the operator and application. Use account UUIDs from authorized account
administration, never emails or browser-supplied selectors.

Server policy refresh is at most five seconds. Authenticated first-party clients
receive only their effective policy via GET `/api/diagnostics/training`, refresh
it every 30 seconds, and fail closed after a failed refresh or the 90-second lease.
Expiry also bounds the client lease. POST ingestion independently enforces current
policy, so stale tabs cannot bypass a kill switch or select themselves for detail.
The same policy gates server route/RPC logs; early records before authentication
use only the global policy. This can omit a targeted request's initial start record,
while its authenticated completion/RPC records remain available. Policy reads add
at most one authenticated GET per active tab per 30 seconds. This does not change
existing browser console timings. Disabling collection stops diagnostic delivery
and log writes, while small local tracking hooks remain mounted.

Changing the live file after initial path/mount provisioning needs no rebuild or
restart. Policy errors fail closed; inspect file provisioning before treating an
absence of events as an absence of failures. Production mount provisioning and
operator changes follow the private managed release process.

## Interface languages

Interface, learning and dictionary translation languages have separate owners.
The interface registry and all learner UI message catalogs live in
`apps/ui/locales`; adding a dictionary does not change interface preferences.
The [localization guide](interface-localization.md) describes the catalog APIs,
source-change review tracking, draft languages, validation and RTL readiness. Runtime
snapshots from an operator-mounted directory can replace compatible wording and
add interface languages without rebuilding. One validated snapshot is pinned per
document; reloading adopts a publication without remounting an active training
session in response to background text changes. Message keys and placeholders
form a compatibility contract; application revisions with different contracts
read separate active files. Bundled and last-known-good catalogs protect startup.


Every new or changed learner-facing label, heading, button, table column,
settings explanation, tooltip, accessibility label, validation or failure notice
must originate in those catalogs. This includes independent page routes, not
only shared components. `i18n:add` scaffolds a new message in active/draft
catalogs; translation review is explicit. UI code still needs to reference the
message. Source audits and the catalog/review checks enforce this contributor
workflow; neither automatically translates arbitrary UI prose.
## Interface consistency

The [interface standard](ui/interface-standard.md) maps typography and control roles to shared presentation components and records remaining gaps in component coverage. New screens should reuse those components and semantic theme roles.

## Library category search

The normal Library searches words, examples and definitions within the same
server-owned dictionary/material selection. Alphabetical navigation shares its
word presentation. The [Library search contract](ui/library-search.md) records
filter, count, cursor and presentation behavior.

Collection progress counts distinct accessible meanings in the learning
language. A meaning is known once both recall directions reach level two,
including manual marks. Remaining is the complement of Known. Opening an
article preserves the collection scope for selection, training and games,
even if the article contains additional meanings. Session counts and the
learner's overall goal are independent of these totals.

The [Platform V2 lexical details contract](platform-lexical-details.md) describes
forms and exercise exclusions by sense and construction, exact relation links,
and per-entry search evidence. The Library displays `pronunciationNotes` on
the sense they describe. A comparison can show a sibling's ordinal, but
navigation requires both the resolved entry and group IDs. A relation's
optional `gloss` carries `targetLanguageCode`, translated `text` and an
optional translated explanation in `note`. The client shows both translations
only for the selected language when the learner reveals them. Editorial
overlays bind these values to the relation's position, kind, text and source
note without adding required translation fields or changing content revisions.


## Release information

Build identity stays with the running application. Localized release notes live
in the database and can be corrected independently. The public no-store release
API serves the exact current version's note and a bounded recent history; the
full `/updates` page paginates the same catalog. Only the server service role can
read or edit it. The managed release process owns publication; editorial changes
do not select an image or authorize deployment. A failed catalog read preserves
update detection, while older clients retain the schema1 announcement format.

## Live collection groups

A label projects its author's collections, including descendant labels. Sharing
that label creates a live group subscription: current and future owned
collections in that subtree become available after the recipient explicitly
adds the invitation. Multiple paths to the same collection remain independent.
Removing one path preserves other accepted paths and the learner's progress.
Rotating an invitation keeps existing subscribers; closing and reopening creates
a new lifetime that requires an explicit new acceptance.

Selecting a received shared label in Collections uses the ordinary main catalog,
not a contents dialog. The server validates the current accepted group lifetime
and applies the group boundary before language, search, sorting and pagination.
Received groups are navigation scopes, never editable personal parent labels.
The Collections catalog shows the author's subgroups with their original names
and collection assignments. For each page the server returns only the labels
and ancestors needed by its visible collections. A collection assigned to
several branches appears in each of those branches. Author labels are separate
from any labels the recipient assigns to the same collection.

A received collection placed in a shared label remains a reference to its
original publication. It never grants access transitively. Publishing borrowed
private entries requires the independent-copy workflow first.

The sharing API lives under `/api/library/label-sharing`. Organization and
collection composition use server-stored preview plans. Confirmation rechecks
the exact audience and composition revision under author admission before
writing. Adding one meaning from its Library card commits the plan in the
background regardless of audience size. Reconciliation reads the existing
receipt and never executes a pending plan. Browser API roles use authenticated
RPCs for collection writes. Group events invalidate collection and note views
without publishing content in event payloads.

The Platform actions `add-to-list`, `remove-from-list` and `delete-user-list`
return HTTP 409 with `collection_audience_confirmation_required` when the
requested change affects a shared audience. No change is applied by that
request. The owner can use the Library's preview and confirmation flow; the
Library composition endpoints currently require first-party authentication and
do not offer a connected-client confirmation flow. Clients must not retry the
action automatically as if it were a transient server failure.

The public SQL migrations describe fresh installations. They are not a managed
upgrade procedure. A managed release needs separately reviewed operational
forward migrations and release authorization; publishing this code does not
change a managed database or application traffic.

### AudioFilms video collections

The AudioFilms web client can request a private collection when it submits
a YouTube `start-learning` action. The verified source context supplies the
video and learning language. The optional `videoCollection` object carries
display metadata only. The DB470 operation records the action, its source,
the selected meaning and the collection association atomically under the
learner's session. A learner, video and language identify one collection.
Its initial name and label path use the video title and channel when available.
Existing actions without this request retain their behavior.

The action receipt supplies the collection ID. The source-filtered
`learning/activity` endpoint also returns owned collections for that video
to a scoped AudioFilms client. Library consumes
`?destination=library&collectionId=…` after authentication and resolves
the requested personal collection under the current account. Training
starts only on explicit selection. Older learning events are not backfilled.

### Caption selection in connected clients

A single `youtube-phrase-practice` text with `alignment: "caption-v1"` can
return groups of zero-based whitespace token indices. Expressions may include
`wordGlosses`, one slot per group index. Missing or ambiguous component
translations remain null. The provider sends source indices for individual
components so that omissions cannot shift meanings to adjacent words. The
response schema is part of the account cache identity. Only the opted-in
caption request uses it. No selection, translation or cache read starts study.

AudioFilms invokes `POST /api/platform/v1/clarify-selection` on an explicit
learner request. The `audiofilms_server` (HTTPS) and `audiofilms_web` (local) grants need platform read and
write scopes. The request uses the existing AI reply allowance and provider
configuration. It cannot invoke editor, training or collection tools. The
first-party assistant routes retain their first-party requirement.

Send `selection`, `contextText`, `languageCode` and optional `dictionaryIds`.
Omission means all eligible dictionaries. An empty selection of sources or
revoked scope never expands to all dictionaries. The shared Library search tool
reads a maximum of three pages of twelve hits per call, with at most three tool
calls. Only verified IDs from those responses may be returned. Equally relevant
matches follow catalog order. An incomplete search cannot authorize a draft.

The response contains the effective dictionary IDs and one to three choices
with a normalized headword, a surface span from the caption, and a short
explanation. A match carries entry and dictionary IDs and the source name.
A miss carries reviewed entry IDs for duplicate detection. Analysis does not
write dictionary entries or change study progress. Draft, translation and save
are separate requests. Test this boundary without credentials with
`npx vitest run tests/api/platformClarify*.test.ts tests/personalAssistantAccess.test.ts tests/api/personalAssistantDiscovery.test.ts`
in apps/ui.

When a caption selection cuts across a phrase boundary, the response explains
the role of the omitted words. A follow-up may supply missing explanation
text only. It cannot change the verified sense. For authenticated AudioFilms
external clicks the v1 lookup reads up to 50 entries (the RPC maximum) because
the order of senses can differ from grouped search.

## Editorial collections and word artwork

`COLLECTION_CATALOG_FILE` points to an operator-provided JSON catalog. Each record
has schema 1 and a `publication: "public"` declaration. The home page may include
the collection ID, title, Russian subtitle, level, language, number of meanings
and cover URL in its initial response. Deploy only metadata and covers cleared
for public distribution. Account or collection visibility still controls access
to meanings, and account-specific progress stays behind authentication.

Set `WORD_MAP_ART_DIR` to a directory containing optional PNG covers named after
catalog keys. The versioned public cover endpoint serves only PNGs referenced
by the public catalog. The `word-map` subdirectory can contain topic contours
and WebP files named for exact meaning UUIDs. The word progress endpoint reads a
meaning's WebP only after authorizing access to that meaning. Deploy those assets
against the verified dictionary bindings of the target environment.
List every deployed meaning image in `word-map/credits.json`. Use a pinned
upstream URL for Word Atlas and `null` for artwork with first-party provenance.
The detail card links to the source and CC BY 4.0 license and identifies the
resized WebP adaptation. An asset with no validated entry falls back to text.
A managed staging environment can use an operator-verified mapping from its
own meaning UUIDs to the bundled production asset UUIDs in
`word-map/staging-bindings.json`. The app uses that mapping only in staging.

## YouTube activity in training filters

The training editor lists YouTube videos from the account’s 50 most recent
activity sources. Selecting a video sets the existing source ID filter.
Selecting YouTube covers all YouTube activity, including videos outside the
recent list. Channels only group videos for browsing. The learning history
preview shows words started in that video. The scheduler considers other
actions too and still applies the current material, dates and review rules.

Video IDs and available source titles work without contacting YouTube.
**Load channel names** requests missing labels for the current search results.
The first-party POST to `/api/training/youtube-labels` takes up to eight internal
source UUIDs per request. The server checks them against the signed-in account’s
current activity before sending only eligible video IDs to YouTube oEmbed.
Provider requests have bounded concurrency, response size and deadlines.
Rate counters apply per server process. The editor keeps labels in memory for
that account and saves only the filter, never the channel, video title or search.

## Text translation usage

Authenticated platform text translation and lookup handlers emit one JSON log event
per request on the `text_translation_usage` channel. The verified registration
identifies the client. The response carries the same random `X-Translation-Id`.
No input text, provider response, page URL, account ID or session identifier is logged.
Validation failures identify the rule and, where applicable, the row, part or counts.
A missing separator at a segment boundary and a permutation of uniquely named
target rows can be reconciled before validation without making a second call.

From apps/ui, pipe a bounded interval of application logs into
`node scripts/text-usage.mjs` for totals by client. Retention follows the application
log policy. Count requests separately from provider attempts. Cache hits, denied
requests and pending checks can have zero attempts. Failed responses may still
consume tokens. Missing usage is unknown. Cached input is a subset of input tokens.
OpenAI reasoning is included in completion tokens. Gemini candidate and thought
counts are separate. Use the per-attempt model and provider for pricing.
This report covers platform text translations only, excluding assistant chats,
article generation, direct browser translation and background dictionary work.

### Reader alignment limits

The default is 60 words. Set `PONTIX_ALIGNMENT_WORDS` to an integer from 1 through
100 to change it. `PONTIX_ALIGNMENT_CONFIG` optionally contains private JSON such
as `{"default":25,"accounts":{"<account UUID>":100}}`. Only the verified account
ID is used. Keep real identifiers out of source control and logs.

For live changes, configure `PONTIX_ALIGNMENT_CONFIG_FILE` with a server-only path
in a read-only mounted directory outside the web root. This replaces the inline
JSON. When neither setting is present the server looks for
`/diagnostics/pontix-alignment.json` in the optional read-only diagnostics mount.
The production image includes `/app/scripts/text-usage.mjs`.
Atomically replace the file within that directory. The access and structured
translation endpoints reread the policy on every request. Remove an override to
return to the configured default. Invalid or unavailable JSON falls back to
`PONTIX_ALIGNMENT_WORDS`, then 60. Use 25 as the fallback during a restricted trial.
Changes to environment variables themselves require restarting the process.

The access response exposes only the effective `alignmentWordLimit`. Existing
Premium, character, output, timeout and quota checks still apply. The limit
does not participate in the translation cache identity. For comparison pipe
application logs through `node scripts/text-usage.mjs --by-limit`. Results group
by client, format, effective limit, length band and targets per request. A plain
translation requests one target at a time. Include failed attempts and compare
similar lengths and target counts. No per-user analytics identifier is emitted.

### Short labels for repeated dictionary translations

The v1 lookup can include `entry.content.summary.shortLabel` for a ready translated
curated entry. A client uses it only for repeated headings in the same lemma and
language, and keeps the full definition and original entry ID. A Pontix Reader
`dictionary-lookup` can select an existing cache with `targetLang`. The profile
setting `off` still takes precedence. Neither operation schedules work.

The server reads `short-labels-<target>.json` in the optional
`DICTIONARY_SHORT_LABELS_DIR`, using the normalized lookup target code.
Without a directory, the earlier Russian and English file settings still work.
Each file has schema `dictionary-short-labels-v1`, source `nl`, its own target, dictionarySlug, scheme
and an entries object keyed by portable source entry key. Each reviewed record
contains a label (one to three words, up to 24 characters, or null) and a digest
from `shortLabelDigest` of the source content revision, translated headword and
translated definition. Publish it with the matching dictionary edition.
Missing or outdated records leave the normal lookup intact.
