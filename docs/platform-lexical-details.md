# Lexical details in Platform V2

The [lookup contract](../packages/shared/types/platformV2.ts) can include
`wordDetails.lexical` for one source-managed sense. Existing dictionaries can
omit this field. `unitHeadword` preserves the spelling of the selected unit
when the article header represents multiple units.

Each variant belongs to the enclosing `entryId`. Its `condition` identifies
the construction within that sense. `label` and an optional `note` supply
learner-facing context. Each `forms` slot lists the accepted surfaces for that
construction. `excludedExercises` controls practice even when a corresponding
form can be displayed. Consumers should apply the exclusion to the variant
before offering a prompt and retain distinct contexts for variants that accept
different forms. `components` can display the pieces of an expression.

A relation carries readable text and may include `targetEntryId` and
`targetHeadwordGroupId`. The two identifiers point to a readable target in
the source dictionary. An authenticated client can follow the link with an
exact `entryId` lookup using the `dictionary-lookup` intent and should verify
the returned group. A relation with text alone has no verified destination.

On a search response, `matchEvidence` refers to that result entry. Its
`kind` distinguishes a headword match from a lemma or form match, and
`text` carries the matched surface. A sibling included for article context
can have no evidence of its own.

`referenceOnly` senses remain readable and can be added to collections.
Their lookup returns a null card state and ordinary learning capabilities are
unavailable. The database enforces training eligibility independently when a
caller attempts a learning action. An independently created personal copy has
its own learning identity.

Platform V1 retains its existing dictionary content shape and omits the
lexical extension. The extension's target source keys and indexing aliases
stay in the lookup pipeline.
