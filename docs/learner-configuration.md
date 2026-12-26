# Learner configuration

## New accounts

PostgreSQL stores the installation's registration defaults in
`private.new_learner_defaults`. The single row is read by the existing Auth signup
trigger. It sets Dutch as the sole initial learning language, and copies material
exclusions, translation and audio swipes, and the personal question reminder choice
into `user_settings`. Edits to the singleton affect subsequent registrations. Existing
accounts, including those using the implicit material catalog, keep their settings.

The initial installation configures Dutch and English in that order as choices.
A new account starts with Dutch as its only active learning language. When the
language offer is enabled, signup snapshots the configured choices. The welcome
step resolves available starter collections among those choices. If the signup
snapshot has become stale, the current operator offer supplies eligible choices.
The learner can select a catalog language even if no starter pack is ready.

The learner selects one learning language. Confirmation requests a saved starter
training when that language has a configured starter. Other languages can be
added later in Settings → Languages. The welcome step yields to pending invitations and resumable
sessions. A catalog-only choice without material leads to the Library so the
learner can add words. See [starter training](starter-training.md).

Confirmation checks the signed-in first-party session and locks the learner's
settings row before saving. A duplicate confirmation or a choice overtaken by
an ordinary material edit leaves the current preferences intact. A later change
to the global configuration does not change a pending learner's choices.

The operator offer controls starter eligibility and its configured order. If the
operator disables `offer_language_choice`, signup keeps Dutch and does not show
the setup. Environments requiring the setup for every signup must keep it enabled.

## Live features

`private.learner_feature_flags` stores one mode per feature.

| Mode | Effective availability |
| --- | --- |
| `off` | Disabled for everyone |
| `targeted` | Enabled for a matching account or access group |
| `all` | Enabled for every eligible first-party learner |

Use `private.learner_feature_users` for individual account IDs and
`private.learner_feature_groups` for existing groups such as `testers`. Group
membership changes take effect on the next resolution. The browser receives its
own effective flags. The configuration, audience, and other accounts are private.

The former question reminder flag and saved preference remain in the database
and the owner configuration API for compatibility. The current training UI
ignores both and omits the separate reminder.

### Paddle Live checkout

The `paddle_live_checkout` flag is installed in mode `off`. An authorized
database operator can target one account for a live pilot, set the mode to
`all` to open purchases, or return it to `off` to close them. For a pilot, insert
the intended account in `private.learner_feature_users` and set `targeted` in the
same transaction. The same flag supports group audiences.

Both the offer and the server-side checkout reservation read the current flag
for the authenticated account. Changes take effect on the next request. A
purchase already admitted or opened at Paddle can still complete. The flag
leaves receipts, draft cancellation, the subscription portal, and signed
webhook processing available under their existing settings. Live credentials
and fulfillment must be configured before opening purchases. Sandbox uses its
existing staging settings.

## Admin editor

The Configuration page at `/admin/reports/?view=configuration` requires the
existing owner permission. It orders the offered languages and controls the
welcome question, swipe defaults and question reminder preference. The configured
primary language must be active in the offer, but does not override Dutch as the
new account's initial learning language.

The configuration shows the current Paddle Live checkout flag and its
audience with read-only access. Checkout control remains with its existing
billing operations.

DB407 gives independent revisions to registration and each editable flag.
The service-only admin RPCs lock the current settings, reject stale revisions,
validate and save each change, and write the before and after snapshots to the
admin journal in the same transaction. The server authenticates the
administrative session and requires same-origin mutations. Learner reads
continue through the DB405 runtime.

## Groups and Product Analytics

Owners manage group definitions in Admin under **Groups**. An account can
belong to several groups. Registration and invitation settings apply when the
account is confirmed. An invitation comes from the existing Admin email
invitation workflow. Group edits do not assign memberships to existing
accounts. Existing members can be added or removed on their user profile.
The profile shows the membership source and configured group benefits.
The `testers` group requires manual membership.

A group can grant Premium for as long as membership and the group grant
are active. Paid access and individual timed grants are evaluated independently.
Dictionary publication and per-group dictionary access use the existing
dictionary access rules.

Product Analytics has its own entry in Admin Configuration. Its audience
defaults to **All**. In **Selected audience**, any selected account or included
group qualifies. An excluded account or group overrides inclusion in either
mode. **Off** disables the account queue for everyone. Audience changes apply without
rebuilding or restarting the app. Existing PostHog events remain in the project.

The app queues confirmed signups, first personal meaning saves, training
starts, and completed training sessions. Delivery uses a separate server-side
runtime setting. Until it is configured, the application sends no Product
Analytics events. Events use a deployment-specific account pseudonym and
omit email addresses and learning content.

[App visits and guest journeys](operations/app-journeys.md) have a separate,
default-off deployment switch. These observations do not use the account ID
or the account queue. To stop both channels, turn off the shared
`PRODUCT_ANALYTICS_ENABLED` server setting.

## Remove a disposable QA account

A profile offers removal only to an owner and only if the server verifies
eligibility. A confirmed Auth email, exactly one linked Auth identity, the
server-controlled boolean `app_metadata.is_qa_test_user`, and the Free tier
are required. Operator accounts, account-owned storage, dictionaries and sharing roots,
Premium grants, Paddle attempts or reservations, training-start receipts,
and consumed meaning training members are protected. Further database references can also block
deletion. The owner must type the account's exact email.

DB407 rechecks eligibility with the Auth account locked and removes the
account and its linked admission request in the transaction that writes the
audit event. Existing foreign keys remove its sessions, identities, and owned
learner data. The learner session boundary rejects the removed session.
A fresh registration with the same email receives a new Auth ID and current
registration defaults.

The action is enabled for local loopback QA. Staging can opt in with
`DEPLOYMENT_ENV=staging` and `ADMIN_QA_ACCOUNT_REMOVAL_ENABLED=true`.
Production never enables this action. Managed upgrades require the separate
retaining migration and release qualification.

### First-run language setup

When the language offer is enabled, new learners choose their interface language,
then one learning language and a translation language. Dutch is suggested;
a learner can select a different catalog language. The interface and translation
choices begin with the browser's system language when supported, otherwise English. The
final choice asks whether to start the guide. Completing setup records only the
chosen learning language, its translation language and the guide choice together.
A failed save can be retried. Other languages can be added in Settings later.
Existing accounts and their paused languages are not rewritten. The existing
introduction continues after the language steps; the separate language help remains available.

Restarting the introduction from Settings opens the same setup with the learner's
saved choices. Keeping an already active language preserves the implicit catalog
when present. Saving a different learning language retains existing active and
paused languages. The revision-checked save rejects concurrent material changes;
the learner can retry. Cancel leaves the saved preferences unchanged. Existing clients that
submit multiple languages through the older initial-choice RPC must update before
using this contract; deployment must account for already-open tabs. The operator's
language-offer switch still controls whether the setup is shown at registration.
