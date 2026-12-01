# Application onboarding

The approved spotlight format now runs inside `TrainingScreen`, on the normal
application route, with an independent Getting started entry at the top of Settings.
The dev preview remains available for historical design review, but the application
imports neither its controllers, fixture cards nor preview storage.

## Behavior

- When a new learner has a pending learning-language offer, first use starts with
  the language grid. The grid uses the saved or detected interface language and
  provides an interface-language selector. A successful account save opens a welcome message. Continue
  starts the training guide when the chosen language has eligible training material.
  Without starter material, the welcome explains the situation and offers Library
  and Learning languages.
- Returning to Training after pausing its language in Settings selects the
  first active learning language when no training session is in progress.
- The guide uses the saved supported interface language (English fallback).
  Language controls write the existing account preferences and translate the tour
  immediately. Learners can choose their translation language independently and
  add a second one later. Invitations and resumable sessions take priority over
  automatic onboarding.
- The short introduction opens a real training, introduces its word/question,
  reveals the answer, explains Learn or rating, and waits for an accepted learning
  action before guiding the learner out of the session.
- Completing the core guide opens the Premium screen for eligible Free accounts
  when checkout is available. Continue with Free opens the Getting started topics.
- Optional topics cover selecting a meaning, actual collection membership,
  creating/configuring/saving a training, speaker/details/report, meaning progress,
  owner invitations, receiving an invitation, languages and appearance. Available
  topics follow the installation's existing feature flags. Getting started groups
  them under Training, Collections, and Languages and Appearance. They can run
  individually or in sequence.
- Search is prepared from the current training word (Dutch `bank` fallback). During
  the library topic it is read-only and cannot be cleared accidentally. The source
  picker highlights a collection actually assigned to the meaning, not a fixed name.
- Sharing follows the normal publication confirmation and copies only a real
  invitation. Receiving requires a real invitation supplied by the user; there is
  no fabricated code or auto-acceptance in the application. Learners can skip
  the receiving topic and move to the next topic or return to Getting started.
  The normal backend rollout/permission fences remain authoritative.
- Missing/disabled targets expose pause/restart recovery after a bounded wait.
  A training with a confirmed missing source pauses the guide at the launch step
  and shows Library and Learning languages. The training screen also offers a
  direct switch when another active language has training material.
  Native dialogs and popover menus keep their usual close/confirmation behavior.
  Pausing closes transient panels using their existing dismiss callbacks; resume
  reopens them through the real control. Unsaved mounted training drafts stay owned
  by the normal training controller.

## State and localization

Stable topic and step IDs live in `apps/ui/lib/onboarding/model.ts`; EN/NL/RU prose
is in `apps/ui/lib/onboarding/locales/`. UI controls expose small stable target
attributes. The guide does not call learning, collection, sharing or report APIs.
Accepted learning, save and clipboard results emit action-only signals; failed
commands do not complete those guide steps.

The validated checkpoint `2000nl:onboarding:v1:<encoded-user-id>` is account-scoped
on this device, separate from prototype storage. Pause is not completion. A full
reload resumes at the current topic's stable beginning; it does not fabricate an
open editor or restore unsaved modal input. This limit is stated in the introduction.
Core completion uses the existing account onboarding preference. Checkpoints and
optional topic progress are not synchronized across devices. Storage failures are
visible and do not prevent manual topic selection.

No database migration, new credential, production traffic change or managed release
is part of this application change.

## Validation

Local Supabase with the public synthetic fixture and a designated QA account:
interface selection EN → RU, translation choice, complete card introduction/reveal/
accepted Learn/exit, prepared library search, actual collection assignment, chosen
collection material, exercises and successfully saved named training.
259 unique focused/regression tests passed across the relevant navigation, settings,
learning, sharing, builder and guide modules; UI typecheck and lint passed. Browser
checks also covered pausing an actual progress sheet, resuming via its status trigger,
restoring RU after reload and all three theme modes.
Shared invitation writes still require the installation's existing write rollout.
The isolated preview is not evidence of account integration.

![Live word introduction](evidence/48-live-word-introduction.png)

![Actual collection source](evidence/49-live-collection-source.png)

![Getting started in actual Settings](evidence/50-live-onboarding-settings.png)
