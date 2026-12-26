# Library search

Entering a query in the normal account Library opens four categories: Words,
Examples, Definitions and A–Z. Clearing the query restores ordinary browsing.
The selected category stays in the Library's owned search state. The feature
has no prototype flag or separate search route in the interface.

All categories retain the selected language, dictionary, collection or label,
part of speech and noun article. Server reads also apply account language pauses,
disabled dictionaries and current source/sharing access. Collection filtering is
by saved entry identity: saving one meaning does not silently include other
meanings of that headword in the match set. Opening an article remains a normal
complete article read under its existing access rules.

Words and A–Z use the normal article row, including article, part of speech and
meaning count. Exact headwords precede inflections and indexed fuzzy suggestions.
A–Z shows the word's alphabetical neighborhood. Examples and Definitions lead
with the matching fragment and identify its headword below. All share result-row
spacing, reading font, separators, hover, selection and focus behavior. Literal
query matches use text weight, without adding a highlight color.

Short category names contain no counts. A single counter sits beside the source
line, above the categories. Ordinary browsing shows the article total in the counter and reveals the exact
article and selected-meaning totals in its action menu (for example, `73 articles · 115
meanings`). Words and A–Z category results retain their separate counter policy. Articles are dictionary article groups, not unique spellings: homonyms
or different parts of speech can form separate articles. Meanings count the
selected entry identities after source and vocabulary filters, before pagination;
they do not count a complete article opened separately. Reducing meanings per
entry can therefore change the meaning total while the article total stays the
same. Examples and Definitions retain their loaded-match counter described below.
The counter remains visible while results scroll. Filter drafts preview the same
active category and use the same counter format. Drafts do not alter the applied
main search until Apply. Older servers without a meaning total retain their
existing single counter rather than showing a guessed value.

Ordinary filter previews use one count-only request under the same authenticated
scope. They consume both exact totals from the same request without continuing through result pages
or projecting articles, learning state or translations. Count requests have no
cursor and do not change the normal 50-group result page. Examples and definitions
retain their loaded-match counter policy below.

Words reads 25 matching meanings at a time, preserving the exact server article
and selected-meaning totals. “More 25” appends one cursor page; the visible list
is not the full match set. Sibling meanings may span pages: matching identities
accumulate, while canonical articles are hydrated once per search scope. The
current-page bulk action refers to the displayed accumulated articles; all-filter
selection still resolves the complete server-owned scope independently.

Word hits carry authoritative article IDs. A first-party `/api/library/articles`
request loads at most 25 distinct articles using one set-based content RPC, then
the common V2 projector batches learning state and progress. It keeps exact-reader
access checks for representatives and every sibling, and never uses a headword
spelling as identity. Bounds remain 50 readable meanings per article, 2 MiB raw
content, 4 MiB with identity, and 8 MiB projected response. Cross-reference target
enrichment is deferred to the ordinary detail read. Existing per-meaning access,
note-material and identity work still scales with the number of returned meanings;
the batch removes request fan-out, not that authorization cost. A partially unavailable
material keeps the category endpoint's unavailable-source count; a revoked
requested article fails the batch closed rather than returning private content.
Transient continuation errors retain the last admitted rows and retry that page;
authority failure clears them. Scope/account changes cancel late responses.
Returning after hiding the Library still revalidates the search before displaying
it; this change does not introduce a cross-activation content cache.

The public fresh-install chain adds migration 375. Managed deployments need the
separate authorized forward-migration/release procedure before this UI revision.

Examples and definitions load 50 matches at a time. More pages require an explicit
“More 50” action; opening a category or filter draft never enumerates unseen
matches for a total. The counter shows the loaded matches with “+” while more
exist, and an exact count only when the last page is reached. A continuation
failure retains the current list and retries the same cursor. Requests are cancelled when query,
account, filters, material preferences or refresh ownership changes. Changes to selected sources, account material preferences and collection
membership invalidate scope-bound cursors rather than broadening results.

The first-party `/api/library/category-search` endpoint validates a bounded body
and pins the database principal to the authenticated account. Only its service
role can execute `search_library_category_v1`; connected clients cannot use this
first-party boundary. Selection predicates run before ranking, counting and
pagination. Exact article projection stays in the shared V2 read path.

The agreed presentation is an open list, without an outer frame. Words,
alphabetical neighbors and matching fragments share the same row geometry,
separators and selected-row marker. The temporary framed comparison and its
URL override have been removed from the Library owner.

The fixed part-of-speech catalog also includes Abbreviations and Prefixes. The
`afk`/`abbreviation` and `vv`/`prefix` labels have the same meaning in the UI
preview predicate and every Library server read (ordinary, collection, material
and category search). Source permissions and noun-only article rules still apply.

Written frequency keeps the global normalized-spelling ranks and all inclusive
rank ranges unchanged. Optional POS observations only order entries sharing a
ranked spelling: observed POS counts descend, then unobserved POS retain their
existing stable tie order. Match tier precedes frequency; spoken and alphabetical
orders are unchanged. Meanings within each POS retain their source sense order.
This applies to grouped browse/search, material scope, headword category search
and collection entry lists. Body category search retains its existing relevance
order.

Fresh installations include the empty private tables
`vocabulary_written_pos_profiles` and `vocabulary_written_pos_frequencies`.
Operators may supply language, normalized spelling, application POS and a positive
observed count separately. The application accepts its existing normalized POS
codes; source corpus tags require an explicit external mapping. Unsupported labels
(including `determiner`) stay unknown; no linguistic category or count is inferred.
The adjunct contains observations, not replacement global ranks, and is not exposed
to application client roles. Installations without it retain their existing order.
Replace observations and their profile revision atomically. Cursor scope includes
that revision, so a changed resource rejects an old page cursor. The public
migration is a fresh-install contract; managed upgrades use the private release
process.

## Practising Library results

Train starts a meaning session in the current training language. The article
counter also offers Set up training, which opens the editor and can handle
a different Library language. Both use the applied source, vocabulary and
query across pages. Checked articles narrow the scope. Selecting all articles
and then unchecking individual rows excludes those articles from practice.
Opening a setup or saving a Pick leaves the current session available to
continue. Train requests a new session immediately. A failed or empty start
leaves the previous queue intact.

For Dutch games, Game opens the exercise picker for the checked articles or
the full current Library filter. `POST /games/words` resolves that scope,
including exclusions and matches on unloaded pages, for the prepared catalog.
The article limit for adding words to a collection does not apply to this
read-only request. A sibling meaning cannot supply extra questions.

Signed-in first-party learners can also practise selected Dutch words and
collections using dictionary questions. `POST /games/dictionary` checks the
original Library selection or the selected meaning IDs against the current
account. It reads only accessible sources and verified same-dictionary synonym
targets. Neither reference entries nor personal copies supply new exercises.
The Library selection supports up to 200 articles and 500 meanings for this
expansion. The Games picker supports up to 500 selected meanings. The server
bounds a full-filter candidate scan at 65,536 meanings and synonym resolution
at 1,500 links. Above these limits the prepared catalog remains available.

Only the source of a dictionary synonym needs to be selected. The target must
still be readable and eligible. “Synonyms only within this selection” requires
both sides. Prepared pairs normally require both meanings, but an eligible
dictionary pair can use its matching prepared synonym question instead.
Antonyms retain the two-meaning rule. A partner is never added to a collection
or enrolled in learning. A small or empty selection stays small or empty.

Simple past singular and plural are separate choices. Each prompt uses the
definition and construction of one meaning. Excluded slots, ambiguous prompts
and prompts that give away the answer are omitted. Prepared questions keep
their feedback. Dictionary prompts use typed answers without invented options
or explanations. A different typed guess for a dictionary synonym stays on
the device for correction. Only finding the requested word or explicitly
revealing the answer ends the attempt. A reveal counts as a miss, while
earlier guesses never consume the daily allowance. Prepared questions and
past forms keep their first-attempt grading. Guest games, stories, topics
and the full catalog are unchanged.

For dictionary questions `POST /games/results` reconstructs the question,
rechecks access, compares the answer to the accepted surfaces and verifies
the grade before calling the existing game progress RPC. Submitted text is
not included in progress. The browser receives the accepted answers for
immediate feedback. This is a practice tool, not a tamper-proof exam.
The existing daily allowance, attempt IDs and no-charge retry behavior apply.
On a fresh Games visit the review list rechecks up to the oldest 100 distinct
source meanings with dictionary mistakes and requires an unchanged question ID.

## Selecting articles for a collection

In ordinary Words browsing, the result counter opens actions for training and
article selection. Selection uses the article rows themselves. A selection can
include manually chosen articles across pages, the current page, or all articles
in the current filter; these scopes are distinct. When all are selected, clicking
an article excludes or restores it. A change of account or search scope clears
the selection. Headword category searches also support selection; example, definition and alphabetical category searches do not yet expose it.

Before adding, the server resolves the selected article identities using the
same Library source and vocabulary filters and reports the number of matching
meanings. Only owned writable collections are destinations. Confirmation
re-resolves that scope and refuses to write if the article or meaning set has
changed since preview. For shared collections, the preview also shows the affected readership. The insert is atomic and skips existing memberships; a lost confirmation is reconciled by reading its receipt without repeating the write.
The operation is bounded to 200 manually selected articles or exclusions,
2,500 articles in the full-filter scope and 100,000 candidate meanings; it fails
closed if the bounds or cursor traversal limit are exceeded. It does not operate
on locally cached result pages or implicitly add all meanings of an article.
