# Access policy

A fresh installation at schema 465 requires login and runs without commercial
plans. It needs no payment keys. Personal meanings and editorial training have
no hundred-item cutoff. Dictionary visibility, reference-only entries, private
lists and invitations still use the normal access checks.

## Installation controls

Use an existing trusted database connection. Read the current policy first.
Change only the fields you intend to change. For example, an operator who has
decided to run plans can enable them with this transaction.

```sql
SELECT public.get_access_policy();
SELECT public.set_access_policy(
  '{"commercialEnabled":true,"dailyLimit":20,"gameDailyLimit":20}', 'Enable account plans'
);
```

The setter records the actor, reason, timestamp, version and resulting policy
in private.access_policy_history. Only the backend service and database owner
have access to these RPCs. The built-in admin users screen allows an owner to
change guest access and both daily limits. Sales, payment processing, provider
safety controls and registration admission have separate configuration.

With plans enabled, each accepted Learn action or graded review counts once
across languages, clients and exercise types, including reviews of personal
words. Looking, listening, revealing the answer and manually marking a word
known do not spend exercises. Preserve event IDs when retrying. The study day
starts at 04:00 in the learner's schedule time zone. A changed limit applies to
the existing count. Premium accounts have no daily cutoff. Setting dailyLimit
to null suspends the cutoff while preserving earlier counts and the separate
assistant and dictation allowances.

Authenticated clients can read public.get_daily_exercise_allowance(). A null
result means the learner is unmetered. Otherwise the response contains limit,
used, remaining and resetsAt. Treat personalMeaningsRemaining in legacy
assistant responses as nullable. A null value removes the storage ceiling.

## Game questions

The default allowances are 20 training exercises and 20 game questions per
study day. The owner can adjust either field in /admin/users. Only the changed
fields are submitted. A change retains usage already recorded that day.
Setting gameDailyLimit to null suspends only the game cap. When commercial
plans are off or the learner has Premium, neither daily cap applies.

A committed game answer spends one question, including misses and answers
with hints. Corrections in the recap and duplicate delivery of an attempt ID
do not spend a second question. The game receipt and charge commit together.
The progress RPCs include allowance when the game cap applies. If another
device uses the last question, the rejected attempt returns HTTP 429 and
the client reads the latest committed state. Training remains independent.

## Publishing a collection

An operator must approve the collection title, level, count and each preview
text for anonymous use. In one database transaction, add the public slug and
list ID to private.guest_collections and the individually approved curated source entries
to private.guest_cards, with unique positive positions, word, definition and
optional example. Verify every approved row appears in private.guest_active_cards. Include enough reviewed words for a full day of practice.
The migration installs no preview content. To rename a route, retain its old
slug in private.guest_collection_aliases. To withdraw the publication, remove
its guest_collections row. Leave the underlying list and learners' data intact.

```sql
SELECT public.set_access_policy('{"guestsEnabled":true}', 'Open reviewed trials');
-- To require login again, independently of plans
SELECT public.set_access_policy('{"guestsEnabled":false}', 'Pause anonymous access');
```

Share /collections/&lt;slug&gt;. Forward /api/guest/ without caching and set
trusted client address headers at ingress. Requests check the live gate before
reading or recording a step. A closed gate or unavailable policy requires
login on the next request. Already delivered content cannot be recalled.
The training response contains only approved card text and trial state.
`GET /api/guest/<slug>/media?cardId=<uuid>` plays a prepared recording of the
word. Add `&language=<code>` to read available translated fields instead.
Both reads require an active trial cookie and a current publication. They
consume neither allowance. The media route rechecks scope and source identity
before sending the result. Missing assets return 404. See [provider safety](provider-safety.md).

A guest sees the device interface language when supported, otherwise English.
The collection determines the source language. A confirmed translation choice
lasts locally for up to 24 hours. The tab starting sign-in offers it for the
same collection for 30 minutes. Only an untouched new account created during
this trial can adopt it. The server checks the account and publication and
leaves existing choices intact. Without a choice, a new learner can set the
translation language before practising, even with no exercises left.

Once a trial has started, the backend can call
`public.guest_library(p_slug, p_digest)` with the digest derived from the trial
cookie. Only the service role can call this RPC on behalf of a guest. A null
slug returns the active collection index and an empty `words` array. A valid
slug or alias also returns the selected publication's approved words,
definitions, optional examples and started flags in editorial order. The index
uses canonical slugs. Ambiguous routes and collections without active cards are
omitted. Disabled guests and expired or claimed trials cannot read either view.

Browsing uses neither allowance, even after all exercises have been spent.
The guest `count` covers only active published meanings. The `started` count
includes meanings started in another collection, because training skips those
meanings. In the training response, `startedToday` counts accepted actions in
this collection on the current study day. `allowance.used` spans all collections
for that day, and `completed` counts accepted training actions across the trial's lifetime.

The browser holds an opaque HttpOnly cookie until the next 04:00 UTC reset. The configured daily limit (20 by default) is shared across topics.
The anonymous study day starts at 04:00 UTC. After five accepted actions the
learner may sign in or dismiss the prompt and continue with the next word.
Neither opening nor closing this prompt consumes an exercise. In the same browser the signed-in learner can save
confirmed results once, even after guest access closes. Existing progress and
ineligible cards are skipped. On admission, a trial binds to one learner.
Free accounts count guest actions within the current account study day
exactly once, including the first five, even when the learner skips saving
progress. On sign-out a fresh guest session carries forward only today's
anonymous usage until the guest reset. Existing usage is preserved. An
import does not charge twice for a historical start and its associated grade.
A guest Learn action imports only a start, with no invented review grade.
The database schedules expiry cleanup through pg_cron. A link opened elsewhere
can recover the topic without transferring the browser's trial history.

Guest games use the same opaque browser session and study day as guest
training. A Dutch collection needs at least three distinct approved words
for definition questions. The game screen uses only those public words and
definitions. The authenticated game catalog and its entry bindings stay
private. The server rechecks admission, the current step and the approved
card before accepting each answer. The one-time admission meter adds current-day
game usage to the account separately from training. Guest question IDs
are local to the publication and never become account game history.

## Guest home

The anonymous home page opens the published Dutch starter with public slug
`dilum-nl-starter`. If guests are disabled or that publication is absent,
the ordinary login screen remains available. A direct public collection URL
keeps its own selection. The introductory hint is shared across collections
in browser storage. Account onboarding and saved training remain separate.

## After registration

The offer to start the account tour appears after a requested import succeeds
and before the first account session starts. If a translation language is
missing, only that choice is requested. Continue starts practice on the selected
collection. The guided path uses the same collection and skips the language
steps. A guided answer counts as a real exercise. Finishing the guide returns
to the training overview where the same session can be resumed. Further topics
remain available in Settings → Getting started.

The account tour decision is separate from language adoption. A successful
adoption identifies a new registration. Without it, an optional browser hint
compares the first guest response time in this tab with the verified account
creation time for a metered trial. This hint affects only the introduction.
It never grants access, claims progress or changes settings. The pending offer
can survive a refresh for 30 minutes in the same tab. A decision is remembered
per account on the device. Existing sessions and invitations take priority.
