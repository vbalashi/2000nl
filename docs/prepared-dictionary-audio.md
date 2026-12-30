# Prepared dictionary audio

The V2 client keeps using its existing entry-audio request and MP3 response.
A server-only optional `PREPARED_DICTIONARY_AUDIO_ROOT` selects a read-only
bundle containing `manifest.json` and immutable MP3 assets. No database change
is required. No provider credentials belong in this bundle.

Manifest shape (synthetic example):

```json
{"schema":"prepared-dictionary-audio-v1","dictionarySlug":"example-dictionary","bindings":{"native-entry-key":{"textSha256":"sha256-of-trimmed-text","assetPath":"assets/immutable-id.mp3","sha256":"sha256-of-file"}}}
```

Bindings use the authorized entry's `raw._source.source_entry_key` and the
trimmed text hash of either its headword or its persisted
`raw.lexical_v1.unit_headword` when the recording reads the complete
expression. The dictionary slug must match the installed dictionary.
Never use a headword-only cross-dictionary lookup. Missing/stale/corrupt assets
for the configured dictionary fail closed, without provider generation. Other
dictionaries and example-node audio retain the existing path. Authorization
is read before resolution and checked again before private no-store delivery.

Publish a complete validated bundle, pin its manifest hash, and switch the
read-only root atomically during an authorized release. To change a voice,
point its logical binding to another immutable asset and publish a new manifest.
The client and content/progress IDs do not change. Existing in-flight reads may
complete against the old bundle, so retain it through the request grace period.
Native source metadata must survive import; otherwise add a trusted server
projection before enabling this feature. Client audioId is a presentation/cache
identity; it is not a file path and is not accepted as arbitrary server input.

## Multiple dictionaries and regional voices

The same root can contain a catalog instead of a single bundle. Place each
immutable v1 bundle in its own direct child directory. For example, the
following synthetic catalog selects the French Canadian recording for one
dictionary. Replace each placeholder digest with the lowercase SHA-256 of
that child's exact manifest bytes before publishing.

```json
{
  "schema": "prepared-dictionary-audio-catalog-v1",
  "dictionaries": [{
    "dictionarySlug": "sample-dictionary",
    "language": "fr",
    "defaultLocale": "fr-CA",
    "variants": [
      {"locale":"fr-CA","directory":"sample-ca-r1","manifestSha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},
      {"locale":"fr-FR","directory":"sample-fr-r1","manifestSha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}
    ]
  }]
}
```

Add an entry per dictionary. The language tag matches the authorized entry's
language code. Variant locales must be the same tag or a more specific tag.
The loader normalizes tags with Intl and has no list of supported languages.
A single variant is sufficient. Existing clients use the declared default.
An internal request for an unavailable locale returns no prepared recording.
No client can provide a filename. The single-manifest format still works.

Selection uses the authorized dictionary slug, native entry key and text hash.
Keep slugs unique, give each variant its own directory, and use directory
names starting with an ASCII letter or digit followed by letters, digits,
dots, underscores or hyphens. No symlinked child directories or manifests.
A malformed root catalog fails closed. A damaged child affects only that
bundle. A missing headword binding returns HTTP 404 for a configured dictionary.
Each lookup loads only the default manifests of the dictionaries it actually
returns.

This format covers prepared headwords. It does not configure on-demand
speech providers, add languages to other application features or deliver
exercise recordings.

## Discover and choose a prepared pronunciation

First-party clients can request metadata for an authorized headword with
`POST /api/platform/v2/audio`. The usual source version and current-card
permit checks apply. The following example uses a synthetic entry.

```json
{"entryId":"75600000-0000-4000-8000-000000000001","listPronunciations":true}
```

```json
{"pronunciations":[
  {"id":"fr-CA","locale":"fr-CA","isDefault":true},
  {"id":"fr-FR","locale":"fr-FR","isDefault":false}
]}
```

Each variant can supply an optional stable `variant` suffix, for example
`"variant":"second"`. This adds another pronunciation within a locale,
with an ID such as `fr-FR:second`. Suffixes use letters A–Z, a–z, digits,
underscores and hyphens. The complete ID may contain up to 160 characters.
Keep one unsuffixed variant for the default locale. Legacy single bundles
return ID `default` with a null locale. Clients should reuse the returned
ID and avoid deriving it from the displayed label.

The list uses matching indexes and file metadata. It skips missing and
stale entries, so a word may have no default or no recordings at all.
The server checks audio bytes against their digest on playback. File paths,
provider settings and text do not appear in the response.

```json
{"entryId":"75600000-0000-4000-8000-000000000001","pronunciationId":"fr-FR"}
```

The latter request returns one private MP3 after authorization is checked
again. Explicit selection and discovery never invoke speech generation.
Omitting both fields preserves the existing playback path. The options
do not apply to example nodes, and only playback permits `prepareOnly`.
The first-party media client exposes `listPlatformV2Pronunciations` and
keeps separate preparation keys for different choices. UI controls and
preference storage are independent of this protocol.

## AudioFilms Connect

Only authenticated AudioFilms web clients with platform read access can request
a prepared headword via POST /api/platform/v2/audio with exactly `{entryId}`.
The authenticated V1 lookup reports `entry.preparedAudio` when the selected
dictionary, native source key and headword hash match. This hint grants no
access. The audio route checks the current Library entry before and after the
read, including the native source key. A missing, changed or invalid asset
returns no recording. The connected path cannot synthesize speech, select a node,
provide text or use training permits.
