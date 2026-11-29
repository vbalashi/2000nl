# Learner configuration

## New accounts

PostgreSQL stores the installation's registration defaults in
`private.new_learner_defaults`. The single row is read by the existing Auth signup
trigger. It copies the primary learning language, ordered material preferences,
translation and audio swipes, and the personal question reminder choice into
`user_settings`. Edits to the singleton affect subsequent registrations. Existing
accounts, including those using the implicit material catalog, keep their settings.

The initial installation offers Dutch and English in that order, with Dutch
selected and both swipes on. English can be selected even on installations that
have no English starter dictionary. Offered languages govern learner selection.
Dictionary and curated collection availability still follow the existing access
and material rules. The Dutch starter recipe continues through its existing
initialization and availability checks.

When the offer is enabled, signup also snapshots the ordered language choices for
the account. The welcome step reads that snapshot, preselects the configured active
languages, and accepts one or more choices. The first selected language in the
configured order becomes the initial learning language. The other offered languages
remain in Settings → Languages, where the learner can reactivate them or add more.
The welcome step yields to pending invitations and resumable sessions. If the
first selected language has no available material, the app opens the Library
so the learner can add words. Otherwise the existing guide leads to training.

Confirmation checks the signed-in first-party session and locks the learner's
settings row before saving. A duplicate confirmation or a choice overtaken by
an ordinary material edit leaves the current preferences intact. A later change
to the global configuration does not change a pending learner's choices.

To adopt another language before building the future editor, update the singleton
through an authorized database operator session. Set `primary_language` to an
active language in the new ordered document, and preserve its schema version.
Set `offer_language_choice` to false for automatic enrollment from the profile.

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

The first flag is `training_question_reminder`, initially off. When off, it hides
the reminder on a visible answer and removes its row and preview from Settings.
The underlying personal preference survives. To roll the flag back, set its mode
to `off` through the operator session. To pilot it, add the intended audience and
set `targeted` in one transaction. The following transaction targets the existing
`testers` group.

```sql
BEGIN;
INSERT INTO private.learner_feature_groups (feature_key, group_id)
SELECT 'training_question_reminder', id
FROM public.dictionary_access_groups
WHERE key = 'testers'
ON CONFLICT DO NOTHING;
UPDATE private.learner_feature_flags
SET mode = 'targeted'
WHERE key = 'training_question_reminder';
COMMIT;
```

An open visible app checks on entry, focus, reconnect and every 30 seconds. Read
failures disable the feature, and an old successful read expires after 60 seconds.
This is a presentation flag. Future flags protecting API actions should also be
checked by the relevant server action. New features need a code integration and
one initial release before operators can control them through these tables.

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

Add an owner-authorized Configuration page to the existing admin console.
The registration section should support ordering language options, choosing the
primary language, selecting initially active languages, enabling the welcome
question and editing the three personal defaults. The features section should
display registered feature keys, current mode and selected groups or accounts.
Both sections should validate the proposed update, save one revision per action,
reject stale edits, and log actor, request, and before/after values in the admin
audit journal. The learner RPCs already provide the narrow read and confirmation
operations. Admin writes should use their own audited server endpoints.

The migration and checks are part of the public fresh-install database contract.
Provisioning the managed environments requires their separate forward migration
and release qualification.
