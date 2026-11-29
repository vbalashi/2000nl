# Live billing readiness

Status: preparation only. Live checkout and fulfillment have unqualified working-tree implementations; this is not a release candidate.

## Offer decision

On 2026-11-28 the owner selected early-bird prices of EUR 6 per month and EUR 60
per year for the initial live offer, without a trial at launch. Whether those prices remain fixed for
existing subscribers on future renewals is undecided. Do not promise a lifetime
price, create a time-limited discount, or assume a price-change policy from this
decision. Confirm tax presentation, supported currencies and renewal terms
against the actual Paddle catalog before publication.

## Existing implementation and gaps

The current application deliberately supports Paddle Sandbox only. Its checkout,
webhook, portal and event ledger are environment-specific. Verified sandbox paid
periods currently participate in assistant allowance checks only when explicitly
allowed; personal-meaning access has a separate sandbox feature switch. A live
subscription must be integrated into all advertised entitlements using a
server-owned authority, not simply presented as a successful checkout.

A release candidate needs:

- A separate, consistently validated live configuration and isolated ledger;
  sandbox tokens, transactions and notification events must never grant live
  entitlements. Checkout initiation defaults to disabled independently of webhook
  ingestion and existing subscriber access.
- Authenticated, durable account-to-transaction binding, signed event validation,
  idempotent processing, ordering, refunds, renewals, expiration and cancellation.
  Include reconciliation and operational recovery for exhausted webhook retries.
- A clear, verified mapping from paid access to every benefit actually advertised,
  including personal meaning limits, assistant and dictation, translations, and
  access after expiry. Do not advertise a benefit solely because the current
  sandbox offer lists it.
- A separately reviewed managed forward migration and release contract in the
  private operations repository, qualified without using the public baseline as
  a production upgrade path.
- A verified live Paddle account and approved exact checkout domain, live
  product and monthly/yearly prices, least-privilege credentials, and a dedicated
  notification destination. Store secrets only through managed secret projection.
- End-to-end sandbox lifecycle and live readiness evidence, monitoring,
  reconciliation, rollback preserving subscriber data, and the usual managed
  release gates. Owner authorization for the exact production candidate remains
  separate from this preparation.

Paddle's [go-live checklist](https://developer.paddle.com/build/go-live-checklist/)
notes that live and sandbox catalogs, keys and destinations are separate and that
live checkout requires an approved domain. Its [webhook delivery guidance](https://developer.paddle.com/webhooks/about/respond-to-webhooks/)
describes retries, duplicate and out-of-order events, and replay after failure.

## Remaining candidate gates (review 2026-11-28)

- This working tree is unfinished. Public `/premium` and settings code has a
  preliminary live path; it has not been browser-qualified or connected to a
  real Paddle catalog and must stay disabled.
- The draft now reserves checkout in the database before contacting Paddle, with
  cross-process claim tests. An indeterminate provider create stays reserved: it
  still needs a safe, tested recovery procedure and a usable cross-plan flow.
  The policy for overdue subscriptions also requires qualification.
- Delivery-retry exhaustion needs an observable, tested reconciliation and
  replay process. Events with unrecognized relevant shapes intentionally return
  non-2xx; without monitoring this can still leave an account unpaid after the
  retry window. A normalizer acceptance test is not an end-to-end delivery test.
- Historical price IDs remain processable when catalog IDs change, but an
  in-place change to an existing subscription's price is not supported by the
  current paid-period projection. Do not promise or perform that operation
  before designing and testing its account binding and period handling.
- A zero-value completed transaction, including a 100% test discount or a free
  trial, is rejected by the current event model. Do not use it for live testing
  or advertise a trial until a separately validated policy exists.
- The DB404 migration and postflight passed on a disposable PostgreSQL 17
  fresh-install baseline, including paid training and refund fixtures. Earlier
  draft tests covered DB401 and DB403. These do not prove a retaining upgrade on
  a managed backup, the installed dispatcher, or rollback. The managed manifest
  remains on HOLD and production admission is denied.

The draft public `/pricing` page presents the selected EUR base prices and
recurring terms without opening checkout. It is not yet deployed or visually
qualified. It must be kept consistent with the actual Paddle catalog: a future
price change requires updating and verifying the page in the same rollout.
The proposed opt-in `DILUM_LEGAL_PUBLIC_ENABLED` permits public terms and privacy
links without turning on the separate account acceptance gate. The mounted legal
resources, wording and deployment still require review before public exposure.

## Staging preparation

On staging, the new billing path requires an explicit rehearsal flag and the
authenticated ID of the designated test learner. It uses Paddle Sandbox with
separate rehearsal prices and a dedicated webhook secret. The public pricing
page does not announce live availability during the rehearsal. The managed
release and the first end-to-end Sandbox payment still need verification.
