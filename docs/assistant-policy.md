# Runtime assistant rules

The assistant reads a private server-side JSON package. One package contains
shared instructions and scenario-specific instructions. The supported schema is:

```json
{
  "schemaVersion": 1,
  "common": "Shared rules and guardrails",
  "prompts": {
    "card-editor": "Card editing instructions",
    "card-search": "Dictionary search and drafting from search",
    "card-clarification": "Reserved example for a future assistant"
  }
}
```

Seed the first private package from the pinned editor and search resources.
Keep their output formats, tool contract, and example replacement instructions.
Put shared language rules in `common`. The conversation language can differ
from the learning language, which governs the card fields. Require a supported
part-of-speech code or the expression classification, and distinguish literal
translations from verified idioms. Preserve the `{{partOfSpeechCodes}}` placeholder
where the prompt lists supported codes. Future scenarios register a key when
their application route is introduced. Their subsequent instruction changes
use this same publication path.

The managed UI reads `assistant-policy/active.json` under its existing read-only
diagnostics directory mount. Self-hosted operators can override the directory
with `ASSISTANT_POLICY_DIR`. Provision the directory for the UI process to read
and only the operator to write. Keep packages and archives outside public Git.
The runtime checks for a complete snapshot on request, at most once every
five seconds per process. Invalid and missing files retain the previous
validated snapshot, or use release-pinned prompts on a cold start. Each request
uses one revision. An opted-in structured feedback attachment records that
revision where available.

Run the publisher from the qualified source checkout with Node.js 22.18 or newer:

```sh
node apps/ui/scripts/assistant-policy.mts DIRECTORY publish PRIVATE_CANDIDATE.json
node apps/ui/scripts/assistant-policy.mts DIRECTORY rollback PREVIOUS_SHA256
```

The publisher validates the complete document, archives it by digest and
atomically replaces the active file. Serialize administrative publication
with any coordinated release operation. Before publishing to production,
verify on staging that A, B, and the rollback to A all produce the expected
policy revision on authenticated editor and search requests. Check that the
container ID and start time stay unchanged. Use synthetic cases to evaluate
card language, classification, idioms, source attribution, and refusal of
unsupported operations. Verify the exact candidate digest before activation.

The API still enforces access, allowance, tool calls, input and output shape,
and card validation. Prompts cannot register new tools or change data schemas.

### Pontix definitions and translations

The optional `pontix-reader-meaning` scenario controls learner definitions
and contextual translation in both Pontix OpenAI formats. Start from the
release resource in `apps/ui/lib/translation/prompts/reader-meaning.json`.
Keep common rules suitable for all scenarios. The effective instruction is
captured once per request and included in the cache identity. Editing an
unrelated scenario does not invalidate these answers. No private policy is
sent to the extension. Selection scope and output checks stay in the API.

Test the same word in two senses (a park bench and a financial institution
for Dutch *bank*). Include an inflected verb, idiom, technical noun and a
mixed target pair such as NL and RU for *keukentafel*. Look for direct,
distinctive explanations with no language announcement, circular wording,
or scene summary. Check the first and second targets independently.
