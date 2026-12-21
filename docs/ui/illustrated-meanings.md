# Illustrated meanings

Only one sense is tested. The word translation names that sense. A translated
definition explains it in a sentence. A translated example clarifies usage.
These are independent fields and must never substitute for each other.

| Situation | Before reveal | After reveal |
| --- | --- | --- |
| Recall the word | One definition and its scene. Switch the definition language in place if its translation exists. Reserve the word position with a fixed, blurred shape independent of the answer. | Fill the reserved heading with the article, word and short translation. Keep the definition and scene. Offer audio and the first example when available. |
| Recognize the meaning | Word, article, part of speech, sense position and audio. One source example provides immediate context. The definition and picture are blurred and inaccessible to assistive technology until reveal. | Show the selected meaning's short translation, definition, scene and first example. |
| Listening, idiom exercises, sentences and word in context | Keep the existing exercise. | Keep its existing answer and actions. |

The language buttons select the definition language for the current run. The
translation icon toggles the short meaning and the example translation together. More opens
the existing word details for forms, further examples and other senses.
The first example stays on the card even when reading it requires scrolling.
Additional examples appear in order while each fits with its translation.
All examples remain available in word details. The reading area scrolls
independently of grading, with the headword pinned on taller screens.

A hint or a reveal cannot grade a card. Ratings retain their existing entry
and direction. A picture is a cue for the existing recall task. Changes to
scheduling or mandatory hint penalties require a separate decision.

## Optional scene index

Set `TRAINING_SCENES_MANIFEST` to a JSON file in a deployment resource
directory to enable scenes. Leave it unset for text cards. The index contains
`dictionarySlug` and `bindings`, keyed by the exact `source_entry_key` for one
sense. Each binding contains `src`, `provider` and `status`.

Store publishable images beside the index using their lowercase SHA‑256
digest as the filename, with a `.webp`, `.jpg` or `.png` extension. The index
references these files by same-origin `/card-scenes/<filename>` URLs. These
URLs are public and immutable. Publish new files before atomically replacing
the index in its existing directory. Retain previously published files for
clients that still have their URLs. A missing or unreadable index yields text
cards until the next successful read.

Each exact training lookup checks the current index. An already-prefetched
card can use the scene from that lookup until its existing prefetch lease
expires. Changing the index requires no application restart.

First-party full-article reads also attach scenes to each accessible meaning
with an exact binding. A training read continues to attach only the current
meaning's scene, including when a current-card permit is used. A missing or
invalid binding leaves that meaning text-only. In the full article the scene
appears when its meaning is expanded, beside its definition and examples.

The provider must be owned or word-atlas. Accept only accept and context
decisions. Both require a nonempty definition. Word Atlas records also require
credit (Word Atlas contributors), source (HTTPS URL), license
(https://creativecommons.org/licenses/by/4.0/) and changes (a description).
Omit unverified matches. Never infer a scene from spelling, ordinal or translation.
The same meaning card is used with or without a manifest. Missing bindings and failed images use the same larger, vertically centered text layout. The heading and definition keep their positions on reveal. No media generation is required during practice.
