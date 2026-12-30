# Prepared dictionary audio

The V2 client keeps using its existing entry-audio request and MP3 response.
A server-only optional `PREPARED_DICTIONARY_AUDIO_ROOT` selects a read-only
bundle containing `manifest.json` and immutable MP3 assets. No database change
is required. No provider credentials belong in this bundle.

Manifest shape (synthetic example):

```json
{"schema":"prepared-dictionary-audio-v1","dictionarySlug":"example-dictionary","bindings":{"native-entry-key":{"textSha256":"sha256-of-trimmed-text","assetPath":"assets/immutable-id.mp3","sha256":"sha256-of-file"}}}
```

Bindings use the authorized entry's `raw._source.source_entry_key` and exact
trimmed text hash. The dictionary slug must match the installed dictionary.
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
bundle. Partial bundles without a binding preserve the caller's existing
missing-recording behavior. Each lookup loads only the default manifests of
the dictionaries it actually returns.

This format covers prepared headwords. It does not configure on-demand
speech providers, add languages to other application features or deliver
exercise recordings.

## AudioFilms Connect

Only authenticated AudioFilms web clients with platform read access can request
a prepared headword via POST /api/platform/v2/audio with exactly `{entryId}`.
The authenticated V1 lookup reports `entry.preparedAudio` when the selected
dictionary, native source key and headword hash match. This hint grants no
access. The audio route checks the current Library entry before and after the
read, including the native source key. A missing, changed or invalid asset
returns no recording. The connected path cannot synthesize speech, select a node,
provide text or use training permits. The first-party path is unchanged.
