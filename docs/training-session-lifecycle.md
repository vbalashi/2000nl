# Training session lifecycle

Status: integrated implementation in PR #35 for issues #25–#29. The complete
change is reviewable together; production deployment is a separate step.

## Ownership

Evolve `useTrainingTurnController` into the single session controller. Do not add
an independent controller beside the active ordinary controller. Meaning and Word
in Context already share its queue and action acceptance path. Idiom and sentence
need content adapters, rather than their own session lifecycle implementations.

A local run identity is created for an intentional Start or validated resume. It
owns a copied `TrainingRunSelection`, the server session identity once bound, and
all its presentation/operation identities. Binding the server ID to a successful
Start is not replacement: it must not cancel that Start's first selection.
Explicit replacement, takeover, exit and account change retire the local run and
invalidate its operations before any successor is opened. Reusing a server ID or
returning to an earlier scope never makes an old operation current again.

Keep separate identities for:

- the run: user, family, local lifetime, bound server ID/generation;
- the visible turn: target/card key and presentation identity;
- a logical operation: run lifetime plus operation identity, across *every* await;
- a transport attempt: retry of the same operation, not a new intentional grade.

Late renderer notifications carry the exact owned selection object. The root
checks that object before retiring a run, including during the synchronous gap
between binding a successor and unmounting its predecessor. Server ID equality
alone cannot authorize an earlier notification.

The selection snapshot is not a snapshot of access, progress, plan revision or
translations. Those remain live. An account/catalog refresh updates defaults and
cannot issue a replacement command. A callback changing identity is not a new run.

## Interface and adapter seam

The root supplies selection/setup intents and renders state from the controller.
The controller owns Start/resume, one current run, cancellation, turn preparation,
accepted-action advancement, terminal decisions and recovery. Family adapters
supply content and translate existing server contracts into these outcomes:

| Adapter operation | Normalized result | Family knowledge retained by adapter |
| --- | --- | --- |
| start / resume | active run, terminal, missing, superseded | Existing request/session shapes and direction |
| validate | active revision, replan, superseded, unavailable | Read-only snapshot endpoint |
| next | candidate, completed, exhausted, superseded, unavailable | Queue/scheduler and target identity |
| prepare | prepared content, pending, retryable failure, unavailable | Word context, expression, sentence/translation readiness |
| act | accepted receipt, rejected, ambiguous, superseded | Existing payload, event ID and reconciliation client |
| retire unavailable member | retired or retryable failure | Existing explicit unavailable mutation |

The controller exposes an observable session state and explicit intents: start,
resume, reveal, grade/exclude, retry, replace, return and exit. `retry` derives its
operation from state: it must not accept arbitrary caller-supplied session IDs.
Selection and preparation adapters receive the owning operation’s cancellation
signal. The controller retains operation identity at the commit seam. Mutations
use the existing idempotent action clients; cancelling a UI operation does not
roll back an accepted server mutation. After each await the controller checks
the full operation, including transports that cannot be aborted. Cleanup clears
a pending operation only if it still owns it.

Preserve `usePreparedNextTrainingTurn` as an internal ordinary preparation seam;
consume a prepared candidate only for its exact predecessor. Its queue prediction
is an optimization, never display authority. Reuse `useCurrentTrainingCard` for
all renderers. Keep card payload models and approved shells family-specific.

## Transition matrix

| Trigger / result | Controller decision | Meaning / Word in Context | Idiom | Sentence |
| --- | --- | --- | --- | --- |
| Start accepted / resume validated | Bind run, latch selection, prepare first turn | Ordinary session and card key | Exercise target and direction | Translation target and recall direction |
| Hidden pane / no display permit | Do not expose actionable presentation | Existing ACK hook | Same ACK hook | Same ACK hook |
| ACK accepted for current target | Expose ready presentation | Word or context prompt | Expression | Prepared sentence translation |
| ACK rejected / expired | Retain target; retry read authority | Existing current-card Retry | Same behavior | Same behavior |
| Reveal | Change presentation only | No grade | No grade | No grade |
| Grade accepted | Settle receipt once; advance once | Promote reserved successor or select | Promote reserved successor or select | Promote reserved successor or select |
| Accepted grade, next preparation fails | Recover preparation; never repeat accepted mutation | Existing accepted-next-unavailable | Shared exercise lifecycle | Shared exercise lifecycle |
| Grade ambiguous | Keep event ID/payload; reconcile | Existing action reconciliation | Existing client reconciliation | Existing client reconciliation |
| Grade rejected | No progress; retain recoverable turn or retire on superseded | Existing action semantics | #24 retirement | Shared exercise lifecycle |
| Content pending | Wait/retry same target; no grade/unavailable mark | Context preparation | If applicable | Existing translation recovery with trailing read |
| Permanently unavailable content | Explicitly retire member, then select | Existing selection port | Existing exercise endpoint | Existing exercise endpoint |
| completed / exhausted | Trust server terminal/count; cancel preparation | Existing finite plan | Shared completion shell | Shared completion shell |
| Explicit replacement / superseded | Retire run/presentation before recovery; no generic Retry loop | Existing root recovery | #24 recovery | Shared exercise lifecycle |
| Focus / online / visible return / periodic check | Read-only validation, fence unresolved authority, no actions | Existing root validation | Shared authority adapter | Shared authority adapter |
| Late response / unmount / account change | Discard old continuation and ref cleanup | #26 regressions | #24 and ACK regressions | ACK and migration regressions |

`accepted` and `ready` are distinct facts. Display failure cannot undo acceptance,
repeat a grade, manufacture completion, or advance the server queue. Pending
translation is neither permanently unavailable content nor session exhaustion.
Authority checks must not issue a review or create a replacement session.

## Characterization evidence and known gaps

`tests/support/trainingLifecycleContract.ts` runs unchanged against all four real
renderers via their test fixtures. It defers the real current-card transport and
asserts hidden/visible ACK gating, canonical target identity, no premature action,
and rejection of late ACKs after unmount or a hidden/return transition.
Removing the aborted-response guard from the real hook makes one contract test
fail in each family (four failures); restoring it passes all 16 contract cases. These tests deliberately enable the
archive/current-card feature instead of relying on the legacy always-ready path.

Additional existing integration coverage is part of the migration gate:

| Tests | Behavior protected |
| --- | --- |
| `useTrainingTurnController.test.tsx` (#26) | Deferred mark success/failure, waiting Retry, explicit/identity replacement, unmount, accepted-action fallback |
| `TrainingScreen.test.tsx` | Start ID binding, defaults, resume, replan, authority, takeover, accepted counts |
| `TrainingIdiomSession.test.tsx` (#24) | Superseded next/Retry/action, no rejected progress, fresh run, late predecessor rejection |
| `TrainingSentenceSession.test.tsx` | Pending translation, trailing recovery read, target/direction, reveal, grade and completion |
| `TrainingSenseCardV2Session.test.tsx` | Actual word/context rendering, current-card ACK/Retry, accepted action versus next failure |
| `useTrainingRunSelection.test.tsx` | Owned selection and current-run checks |

## Runtime modules

The controller is composed at existing seams, not replaced by a second active
ordinary controller. `trainingOperationScope` is the shared operation owner. Its
leases span the complete logical operation, including a wait before selection;
replacement/cleanup abort signals and invalidate commits even when transport
cannot be aborted. Channels keep preparation and an accepted action independent.
A translation preference update can refresh preparation without discarding an
accepted grading receipt. Acceptance is captured before dispatch and reconciles
the exact target against refreshed member consumption, so a snapshot that already
includes an in-flight grade cannot make its later receipt increment progress twice.

- `useTrainingPilotController` owns Start/Continue intents. Its operation flows
  through `useCommitTrainingPilotDraft`, which dispatches the family request and
  then uses one binding/plan/selection path. Closing or superseding an intent
  prevents a late result opening a run. A new Start reads the account's active
  run generation before dispatch. A retry of an uncertain Start keeps the
  request ID and expected generation. Under the account lock, the database
  resolves an existing receipt first and checks the expected generation for
  a new request. A mismatch leaves the active run unchanged and allows the
  learner to issue a fresh Start.
- `recoverTrainingRun` reads and classifies every family's saved run with one
  verdict. Root preflight validates available language/material; the root applies
  the normalized run to selection/UI state rather than maintaining three resume
  machines. Binding a Start server ID does not cancel its first selection.
- `useTrainingTurnController` remains the ordinary/Word in Context adapter for
  queue rhythm, exact prefetch consumption and accepted-action advancement. Its
  former load/recovery generations use the common operation owner, including
  the #26 mark/Retry regressions.
- `useTrainingExerciseSession` owns idiom/sentence preparation, unavailable-member
  retirement, reveal, grading, terminal progress and pending-content recovery.
  `trainingExerciseAdapters` supply only target-specific transport and content.
  The renderer files no longer own load/action generations or duplicate loops.
- `useTrainingSessionAuthority` owns read-only checks and coalesced replans;
  every family uses its return/reconnect/poll policy. Its leases reject late
  responses across account changes, same-ID replacement and offline transitions.
- `useTrainingExerciseProgress`, `sessionLifecycle` and the existing session
  finalizer preserve server terminal counts and clear only terminal saved runs.

An uncertain grade retains its candidate/result/event ID; the explicit Retry
reuses that frozen intent and alternative grade buttons wait. Once accepted,
Retry prepares the next card without repeating the mutation. A snapshot can
retire an externally consumed/unavailable visible member; an unchanged member
keeps its revealed presentation. New independent sentence runs remain paused by
the existing product policy; legacy sentence restoration uses the same lifecycle.

Pending translation retains its subscription during recovery reads. Hints are
coalesced into one trailing read; clearing/rejoining the subscription mid-read
would create a self-sustaining recovery loop. `TrainingSentenceRecovery.test.tsx`
exercises the actual production registry, reconnects, sparse fallback, scope
replacement, failed translation and late responses.

## Verification and release gates

1. #24 and #26 regressions landed before moving their behavior. #27 establishes this
   contract and common presentation tests.
2. #28 reuses the ordinary controller and shared operation owner; Start and
   saved-run recovery have common verdict/binding paths. Replaced root authority
   listeners, counters and family resume branches are deleted.
3. #29 connects idiom/sentence adapters to the common exercise lifecycle. The
   old renderer generations, event IDs and load/action loops are deleted.
   Pending translation keeps bounded hints, sparse fallback and its trailing read.
4. Verify the complete four-family integration, including desktop/mobile,
   hidden/return and real ACK. Release the complete integration as one candidate.

A single generic component that receives many family flags would retain scattered
lifecycle decisions. A new owner wrapping unchanged controllers would create two
owners. Both are rejected in favor of replacing orchestration at the existing
controller seam. Database/FSRS, action semantics, authorization, provider jobs and
visual redesign are outside this migration.


## One-card lookahead for ordinary recall

The ordinary meaning renderer can reserve the second eligible member of an
active run. Reservation takes the run and source locks, checks the exact
session order, source version, card-state revision and current train access,
and expires after at most two minutes. This applies to shared collections as
well as personal and curated material. A reserved ID carries no current-card
read or write permission.

When an answer is durably recorded in the browser, the exact reserved snapshot
can replace the current card. The browser sends the frozen action using its
original event ID and account. A transient failure retains the command for
recovery. Server acknowledgement of the previous grade advances progress and
allows the reservation to become the current permit. Promotion requires that
the card is now first, the run is still owned, and the bound revisions match.
A shared card can finish with its original short reservation after access is
revoked. A changed target returns to existing selection and replacement.
The short-lived reservation and current permit never authorize Library reads.

Delivery belongs to the signed-in account. Leaving the session keeps the
queue active. A replacement Start checks all three queues under the same
account lock and can proceed only after every pending rating has a result.
An unresolved rating keeps the selected setup available for retry. A final
rejection leaves a dismissible notice for the original account. If Known won
the race, the client refreshes the exercise. If the rating arrived first,
replaying its event ID returns the original receipt.

While an idiom or sentence is visible under a reservation, the assistant keeps
the typed question in the composer. The learner can send it after the visible
target becomes current. The exercise answer is omitted on the front. Revealing
the answer preserves the presentation identity. Changing the card, screen or
panel lifetime leaves a late editor draft available for manual opening.

The browser advances at most one card past a confirmed grade. It can record a
grade on that visible successor while the preceding grade is in flight.
Both event IDs survive reload, and the successor is delivered only after its
predecessor is accepted. A terminal scheduler rejection frees the queue and
reconciles the run. Pending writes in other tabs block competing grades.
If local storage or an exact ready reservation is unavailable, the normal
server-confirmed path handles the click when no conflicting grade is pending.
The session retains one loading deadline through successive keyed renders.
Loading feedback fades in after half a second, and the arriving card fades in
when ready. Reduced motion disables the fades. Review history, counts and completion still use server receipts.

The Training → Translation choice (Word in Context) also uses this reservation.
Its prepared snapshot includes the translated example bound to the session member
by content-node ID and source fingerprint, plus a fresh `definition-to-word`
training projection with its own progress actions. Preparation can only advance
with this complete snapshot and a live reservation for the same run and account.

When the successor is still preparing, the browser queues the current grade and
leaves the answer visible for up to half a second before showing loading. After
server confirmation, the next card still needs display authority. A missing or
rejected preparation returns to authoritative selection or a fresh current-card
read. A grade whose receipt is still pending exposes Retry, which resends the
same stored event. A session, account or language change discards prepared text.

## One-card lookahead for idiom and sentence recall

Idiom and sentence recall use the same durable grade transition and preserves the exact
exercise target, direction and event ID in its queue. While the current
presentation has authority, the server can reserve the second eligible member
for that run generation. The browser prepares its content through the ordinary
authorized dictionary projection. Once the grade is stored locally, the
prepared idiom can display while the grade is sent.

The reserved card has no current-card authority. After the server accepts the
previous grade, promotion revalidates the ordered target, access and content
and state revisions before issuing the current permit. Missing preparation,
storage or reservation uses the server-confirmed path. A lost grade response
can be replayed after reload with its original event ID.

For a saved sentence run, lookahead requires a ready translation of the exact
example in the configured language. A read of the reserved target never starts
translation generation. If the translation is missing or pending, acceptance
returns control to the normal selection and translation recovery flow.

## Session presentation continuity

The session header and `TrainingSessionProgress` outlive individual card renderers.
`TrainingSessionChrome` owns indicator visibility: a finite planned run retains its
track during preparation, display-authority reads, recoverable failures, grading
and completion. Exercise renderers cannot hide it by phase. Explicit progress-off,
unlimited and ordinal preferences retain their count presentation. Meaning and
Word in Context use `TrainingSessionFrame` outside the keyed card; idiom and
sentence keep the same header in their session-owned layout. Terminal counts
remain authoritative; ordinary lookahead uses the short server reservation for initial display.

`useTrainingAudioPlayback` owns a separate audio request lock for all families.
Audio preparation does not set a card-wide action/busy state. Duplicate play
requests coalesce while pending; replacement, hidden presentation and unmount
abort and fence old audio completions, even if the transport ignores cancellation.
`useCardVerticalSwipe` handles upward audio in both card renderers, while respecting
interaction preferences and leaving scrollable reading areas to native scrolling.
Family-specific payloads, audio targets, learning actions and card layouts remain
with their existing adapters and renderers.


## Switching training sessions

Selecting a saved training changes the displayed recipe and its availability.
Saving a Pick opens that recipe. Neither action starts a session. Selecting the
current unfinished training again exposes Continue. Start and direct Train
actions in Library and Progress request the new session without confirmation.
The grade delivery barrier and session authority checks still apply.

An accepted nonempty start replaces the old queue. Already recorded answers
stay in the learner’s history. A failed start transaction rolls back. A start
that finds no cards returns `{"runStatus":"empty","plannedTotal":0}` with no
session identifier. The provisional claim, queue and generation changes roll
back together. Only the idempotency receipt is retained. A replay of this
request returns the same empty outcome, while a fresh start can plan again.

A missing response can occur after commit. Retry with the same request ID to
resolve the outcome. Once a nonempty start has committed, a failure to load
its first card is a presentation error. Retry that card in the new session.
