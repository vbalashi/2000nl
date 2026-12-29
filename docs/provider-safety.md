# Translation and audio generation safety

The text, generated-draft and TTS APIs authenticate before looking up an artifact.
Connected clients still need `platform:write`; first-party requests use the same
existing authentication interface. `POST /api/tts` now always requires this
identity, including installations that do not enable optional admission. Its GET
continues to serve only public 16-hex keys; entry audio has a separate 64-hex
namespace and retains its live source/access checks before and after resolution.

Only send text suitable for public audio to `POST /api/tts` or
`POST /api/platform/v1/audio/resolve`. A generated URL can serve audio
without a login and can be cached publicly for a year. For personal entries
use `POST /api/platform/v2/audio` with the entry identity. Keep its response
private and out of persistent browser caches.

## Input and technical admission

All generation inputs are bounded before provider calls. Streaming JSON reads
have a byte envelope of `12 * max characters + 32768`, allowing escaped Unicode
and metadata without accepting unlimited ignored fields. String limits count
Unicode code points and independently bound UTF-8 bytes to four times that limit.

| Setting | Default | Maximum accepted configuration |
| --- | ---: | ---: |
| `PROVIDER_TRANSLATION_MAX_CHARACTERS` | 24600, across texts and context | 100000 |
| `PROVIDER_TRANSLATION_MAX_ITEMS` | 128, including context if present | 512 |
| `PROVIDER_TRANSLATION_MAX_OUTPUT_TOKENS` | 8192 for ordinary OpenAI/Gemini calls | 32768 |
| `PROVIDER_AUDIO_MAX_CHARACTERS` | 2000 | 8000 |

Translation defaults reuse the dictionary request character/item envelope. The
2000-character audio default preserves the existing entry-example allowance and
also accepts long phrase consumers of the legacy endpoint. The source resolver
still bounds dictionary headwords to 160 and entry examples to 2000 characters.
Prepared dictionary audio does not initiate paid generation.

The following settings exist separately with the prefix `PROVIDER_TRANSLATION_`
or `PROVIDER_AUDIO_`. Set the same values on every UI replica. Invalid values
fail closed; none of these settings is browser-controlled.

| Suffix | Default | Maximum accepted configuration |
| --- | ---: | ---: |
| `REQUESTS_PER_MINUTE` | 20 starts/account | 1000 |
| `GLOBAL_REQUESTS_PER_MINUTE` | 200 starts | 10000 |
| `CHARACTERS_PER_MINUTE` | configured max input times account starts | 100000000 |
| `GLOBAL_CHARACTERS_PER_MINUTE` | configured max input times global starts | 1000000000 |
| `ACCOUNT_CONCURRENCY` | 2 active generations | 32 |
| `GLOBAL_CONCURRENCY` | 2 active generations | 128 |

These are configurable technical overload controls, not subscription allowances
or a currency budget. Translation and draft calls share a family; public and
private TTS calls share another. Postgres checks both global and account capacity
atomically in a short transaction. A claim reserves one start and its input
characters in fixed 60-second windows. Cache hits, coalesced requests and rejected
claims do not reserve generation units. Success/failure releases the active slot;
failed attempts keep their spent minute reservation. Provider transport retries
and fallback occur inside that one bounded operation, so reservation counts are
not billed request counts. Ordinary output tokens are capped; dictionary jobs
retain their existing profile/output limits and separate queue admission.

AudioFilms uses phrase/span translation and dictionary audio. Pontix Reader
uses the authenticated text endpoint for account-backed reading.
Allowed text purposes preserve established connected-client values:
`youtube-phrase-practice`, `youtube-recall`, `youtube-span-translation`,
`pontix-phrase`, `manual-dictionary-card`, `dictionary-headword`,
`dictionary-meaning`. An arbitrary purpose cannot create another paid cache key.
Audio keeps its existing purpose allowlist. Language/voice selection is unchanged.

## Connected translation profiles

Both clients use the same authenticated translation endpoint, admission and provider
transport. Keep the two index spaces separate. In `Ik — bel je op.`, the two parts
of the verb have indices 2 and 4 in a caption, and 1 and 3 in Reader. Reader
numbers words inside the selection and segments the translation separately per
target language. A caption groups source tokens into dictionary units. Do not
reuse one profile's output or cache key for the other. The legacy plain text
contract remains available without either profile.

The read-only lookup checks the same `platform:write` translation grant before
reading private artifacts. A miss returns `missing` without claiming work.
It rejects Reader requests and plain `pontix-phrase` requests.
Reader checks expiry during admission. A generic read would bypass that check.

### AudioFilms web translation access

`GET /api/platform/v1/translation-access` requires a connected
`audiofilms_server` or `audiofilms_web` session
with both `platform:read` and `platform:write`. The no-store response
contains only `accountId` from the authenticated user, `commercialEnabled`
and `contextTranslation` (`allowed` or `premium_required`). Scope and
registration checks apply in every rollout mode.

By default, the endpoint reports `commercialEnabled: false` and
`contextTranslation: "allowed"` for this product. Existing text and cache
requests retain their prior behavior. Only the server setting
`AUDIOFILMS_TRANSLATION_ACCESS_ENABLED=1` applies the 2000nl commercial
policy to AudioFilms web. Any other value, including `true`, keeps the rollout
disabled. Enable it only once all serving instances and the
web player support this contract. The global commercial
switch must also be on for the Premium requirement to apply.

When enabled, the server resolves current access on every text generation,
cache lookup and caller-supplied `item` draft translation, including legacy
routes. The verified AudioFilms web registration selects this policy regardless
of translation purpose. First-party text requests and lookups can address
the same account's cached captions. They also require access for
`youtube-phrase-practice` (the default), `youtube-span-translation` and
`youtube-recall`. This leaves first-party dictionary translations and
other connected clients unchanged. A free account receives
`403 premium_required` before any artifact or generation work. An unavailable
policy returns `503 access_unavailable`. These checks leave dictionary reads
by `entryId`, assistant replies and prepared lessons under their own rules.
Clients should stop background translation when access is denied and
check the current account and entitlement before serving private local copies.

## Caption alignment

A single `youtube-phrase-practice` text of at most 64 whitespace tokens can opt
into `alignment: "caption-v1"`. Optional `contextText` supplies earlier dialogue.
Only `text` contributes indices, including positions occupied by punctuation.
Use `youtube-span-translation` separately to translate an exact selection.

OpenAI returns one structured translation with optional contextual units.
Each unit contains
ascending, zero-based source token indices, a kind (`word`, `expression` or
`separable`), a lemma and a gloss in the target language. Discontinuous units
may skip intervening tokens. Invalid or overlapping links are discarded.
Other providers can return just the translation.

The requested format and OpenAI response schema participate in the private
provider-work key. Translation and alignment share the same admission and
artifact. The existing `/api/platform/v1/text-translation/lookup` endpoint reads
the exact same account and input without scheduling work. No dictionary or
learning mutations follow from a translation. The contract is covered by
`tests/openaiTranslationContract.test.ts` and `tests/api/providerSafetyRoutes.test.ts`.

## Guest collection media

Guest media reads use the service-only `guest_collection_media` RPC and
never start a provider request or accept free-form text. Mount the prepared
dictionary manifest and recordings through `PREPARED_DICTIONARY_AUDIO_ROOT`.
The dictionary, entry key, language and headword must identify a valid
recording. Guest playback covers only the word.

A translation must already exist in the shared dictionary cache. Resolution
uses the current source revision, translation identity and policy without
network probes. Only the matching published headword, definition and optional
example can be returned. Ambiguous or stale fields are omitted. No personal
translation, raw entry, provider metadata or audio URL is returned. Check
coverage of each publication and intended language before opening access.

## Recovery and response compatibility

Migration 376 adds server-only coordinator RPCs. They require `service_role`, not
browser JWT/session claims. Tables live in `private`, have RLS enabled and grant
no direct application-role access. Text/draft keys include the account, normalized
request, provider configuration, prompt revision and protocol revision. The v3
text protocol does not consult historical `platform_text_translations` records;
old pending/failed rows cannot block new requests. Response fields for ready text,
literal translations, comments and provider/fallback provenance are preserved.
The opaque translation ID and `translationPolicyVersion` advance to v3.

A confirmed claim gets a random token and a 300-second lease. Network generation
has a 240-second operation deadline, with fetch cancellation inherited by retries
and fallback and cancellable Google GAX calls using only the remaining deadline for each
voice fallback; SDK transport retries are disabled inside that operation. No transaction remains
open during I/O. Publication/failure checks token, status and expiry after taking
the row lock. A late owner cannot publish or make a local TTS file visible.

Failed attempts back off 5 then 20 seconds. The third failure has a 15-minute
cooldown; a subsequent admitted request starts a new three-attempt episode.
Expired pending leases recover under the same fence and backoff. There is no
unbounded immediate retry loop. An unconfirmed DB response fails closed and leaves
recovery to the lease. A process may still die after a provider accepts a request;
transport cancellation cannot guarantee cancellation of provider-side billing.

Concurrent text requests return HTTP 200 `status: pending` with `retryAfterMs`.
TTS waits at most two seconds for another generator's shared result, then returns
retryable HTTP 503 `audio_pending`. Admission returns 429 `rate_limited`, provider
failure returns 502 with a closed error code, and coordination/lease uncertainty
returns 503. No raw provider diagnostics are sent to clients. TTS and text responses include
`Retry-After` when applicable, alongside `retryAfterMs` in their JSON.

## Shared audio storage and retention

Postgres stores the winning MP3 as base64 in the private artifact result so a
second replica can read it without running the provider again. The MP3 is capped
at 8 MiB and the coordinator JSON result at 12 MiB. Base64 adds about one third to
raw byte size; WAL, replicas and backups add further storage cost. A local atomic
file cache duplicates these bytes for playback speed and is optional. Local disk
failure cannot discard the committed shared result. Public and private audio
remain separate artifact kinds and delivery namespaces.

Ready artifacts other than newly tagged Pontix text translations retain the
existing persistent-cache policy. Previously written text and draft results are
retained until their account is deleted. An audio artifact is attached to its generating account. Account
deletion cascades shared coordinator records. Local cache files have the existing
operator-managed disk lifecycle and do not acquire an account-based expiry.
Operators must budget and monitor DB/disk/backup growth before enabling this on a
managed installation; this change does not claim a fixed total storage bound.

Hourly retention removes up to 1000 abandoned pending leases older than one day,
up to 1000 failed records older than seven days and up to 1000 old admission
windows per run. Deleting an expired
lease cannot authorize its old token. Active admission queries use the partial
family/expiry index, excluding stale leases by a clock captured after admission
serialization. Shared lookup and admission add DB reads and short family-wide
serialization; they are not free and do not constitute a throughput benchmark.

## Installation and managed rollout

Public fresh installations apply migration 376 after the existing baseline and
subsequent migrations. The app requires all three new RPCs; missing schema fails
closed with 503. Keep public/private TTS cache key formats and existing filesystem
paths during an upgrade. Historical text-cache records are left untouched for
rollback; rolling back the app can expose its previous stale-row behavior.

A managed release requires a separately reviewed forward equivalent of migration
376, updated schema/postflight qualification, storage/backup capacity assessment,
consistent safety configuration on all replicas, qualification of gateway/RPC
payload limits for base64 audio (up to 12 MiB), and owner release authorization.
The public numbered migration is not a managed upgrade command. No managed
resources or credentials are needed for the regression tests.

Migration 378 adds an optional bounded housekeeping function behind a dedicated
NOLOGIN role and removes implicit PUBLIC execution from the seven legacy RPC
signatures that remained callable by unrelated login roles. Existing anon,
authenticated and service-role callers retain explicit grants. This proves the
database role matrix used by the application; it is not an inventory of every
external SQL client, which must be reviewed separately before managed rollout.
The function's
`system_identifier` argument rejects an accidental connection to a different
PostgreSQL cluster, but it is not a physical-clone identity: a restored or cloned
data directory retains that identifier. Managed execution must therefore also
pin the expected host, endpoint and network path, keep the service credential
outside the application, and verify those gates before invoking the function.

## Observing translation and audio

The server and dictionary translation worker emit structured JSON records on the
`provider_diagnostics` channel. Schema 1 identifies the service and provider
without logging text, URLs, account identifiers, credentials or response bodies.

- `transport_attempt` records one completed translation or synthesis transport
  attempt, including retries and fallback calls. HTTP duration measures time to
  response headers. SDK duration measures time to the unary result. A transport
  success can still contain an unusable translation or unusable audio. The
  `inputCharacters` count covers Unicode code points of the submitted text,
  including prompts or markup where applicable. Provider invoices use their own
  units. A process that exits during a call can lose its completion event.
- `provider_configuration` records an explicit invalid API key or exhausted
  shared provider quota. Generic authorization failures and rate limiting appear
  only in transport outcomes. Confirmed classifications cover OpenAI-compatible
  structured codes, Google's API key error details and DeepL's quota status.
- `audio_resolution` counts successful server resolutions of prepared audio,
  cache hits and generation. The entry endpoint labels preload requests
  separately. Legacy resolve endpoints only observe a resolution.

The shallow health response reports `providerDiagnostics.schema` and
`providerDiagnostics.browserEnabled`. These describe the running server's
capability and browser policy. Older open tabs can still run older clients.

With first-party browser diagnostics enabled, explicit training and library
audio actions produce observations for the request and the result of preparing
and starting playback. Automatic playback and speculative preparation are
excluded. Explicit dictionary translation requests and retries on supported
first-party surfaces report when the translation service returned a result.
Automatic translation preparation, connected clients and pending jobs remain
separate. A ready translation observation does not measure browser paint.
Browser start, result and cancellation use a random per-action request ID.
Count final outcomes at most once per actor and action and exclude pending or
cancelled observations. These reports are unsampled within the existing shared
telemetry budget and can be lost during disconnection, navigation or shutdown.

## Pontix Reader translations

### Access

`GET /api/platform/v1/reader-access` accepts a bearer token from
`pontix_chrome` or `pontix_chrome_reader_test` with both `platform:read` and
`platform:write`. A successful response is private to the current account and
uses `Cache-Control: no-store`. For example, a free account with two unused
assistant replies receives the following response.

```json
{
  "commercialEnabled": true,
  "contextTranslation": "premium_required",
  "readerDiscussion": "allowed",
  "alignmentWordLimit": 60,
  "aiRepliesRemaining": 2
}
```

With commerce enabled, the server resolves effective Premium using the
assistant access policy, including time-limited manual and group grants.
Premium accounts and all accounts with commerce disabled receive
`"allowed"` for both capabilities and `null` for the unmetered reply
balance. A free account with zero replies receives `"allowance_exhausted"`
for `readerDiscussion`. Discussion availability describes the independent
assistant allowance. It grants no access to the translation itself.

Check access again after account changes and returning from billing.
Every translation request independently checks access before a cache hit,
a pending job response or generation. This includes first-party requests
for the Pontix profile, the legacy unversioned API and plain Pontix text.
Connected Pontix clients must specify `purpose: "pontix-phrase"`. Other
connected clients cannot select this profile. The generic cache lookup
does not serve Reader results. The same entitlement applies to Pontix
requests with free-form `item` drafts on `/api/platform/v1/translation`.
Pontix also uses `contextTranslation` for creating a new AI dictionary
article via `POST /api/platform/v1/user-dictionary/generated-entry/draft`
and its unversioned alias. The server verifies access before calling the
model. Searching, reading by `entryId` and explicitly saving an existing
draft via `/user-dictionary/generated-entry` retain their own access checks.
Neither translation nor AI article creation consumes assistant replies.

Use `403 premium_required` to offer Premium. A missing or invalid session
returns 401. Scope or client restrictions return 403 with a distinct error
code. Failure to resolve entitlement returns `503 access_unavailable`.
Clients should preserve basic translation on errors and avoid submitting
text to an alternate paid profile. Provider throttling remains a separate
429 response.

### Request and response

Authenticated `POST /api/platform/v1/text-translation` requests with
`purpose: "pontix-phrase"` and `format: "reader-v1"` require the same write scope
as plain translation and a Pontix client or first-party session. Provide
`text`, `contextText`, zero-based UTF-16 `start` within that context and
`targets` (one to four distinct language codes). Clients supporting older
single-language deployments may also send `targetLanguageCode` equal to the
first target. Any other value is rejected before a provider call. The extra
field has no effect on work identity. Sending `targets` or `start` without
`format`, or mixing `alignment` with `pontix-phrase`, returns HTTP 400 before
admission. Plain Pontix requests omit those fields. Selection and context limits
are 2,000 and 4,000 UTF-16 units. The server enforces the effective `alignmentWordLimit`
(default 60, maximum 100). A longer selection returns HTTP 400 with
`reader_alignment_limit` before provider work. Words are numbered from zero in
source order, including repeats. The worker validates the occurrence again.
The server uses the configured OpenAI-compatible translation service. A missing
configuration or an invalid structured result never triggers an extra plain
translation. Plain translation remains a separate explicit request.

The model identifies the language of the selection in context as part of the
same call. For a target matching the source, it is asked for a short definition
in context or a simpler restatement. Other rows still translate the selection.
Changing the presentation order does not change the cache identity. Plain
Pontix requests to OpenAI use the same instruction without word alignment.

A ready response includes the detected `source` and `translations` in the
requested order. Each row has a `target`, `segments` (concatenate text in
order, ids point back to source words), a contextual `glosses` array with one
value per source word and a `note` (empty string when omitted). Segment text
must reproduce the translation exactly, including spaces and punctuation.
Empty IDs allow punctuation. Pending responses follow the existing retry
protocol. Links and counts are checked
before storage and after a cache hit. Semantic accuracy still depends on the
model. No dictionary, card or history mutations occur.

Reader results are keyed by authenticated account, exact selection, surrounding
sentence, position, language set and generation configuration. Model output may
quote original words. No input sentence, page URL or provider credentials are
stored as separate cache fields. Changing display order reuses the same artifact.
The database checks the 720-hour lifetime from completion on each claim.
A cache hit neither extends it nor reserves generation quota. The same lifetime
applies to new plain Pontix text translations. A partial index restricts cleanup
to tagged ready text. Active public pg_cron installations sweep up to 1,000
expired rows every five minutes. The guarded housekeeping function performs
one such batch per invocation for operators with pg_cron disabled. An overdue
sweep can delay physical deletion. Expired entries cannot satisfy a new claim.
The migration leaves earlier untagged results and unrelated products alone.

### Pontix reading questions

When a ready Pontix translation includes `discussion: "v1"`, the connected
reader may send an explicit question to `POST /api/platform/v1/reader-discussion`.
This requires read and write scopes and the standard AI reply allowance.
The request includes the exact selection and UTF-16 position in its sentence,
the displayed answer, target, question and up to four previous question/answer
pairs. The route has no dictionary tools, URL field or transcript store.
Do not log request or response bodies. Automatic retries can use more allowance.

Use the [shared policy publisher](assistant-policy.md) with the optional
`pontix-reader-discussion` key to revise editorial guidance. Keep common
instructions appropriate for all scenarios. The bundled resource is the
default if the scenario is absent. Account access, input limits, tools,
language selection and response validation remain server-controlled.
