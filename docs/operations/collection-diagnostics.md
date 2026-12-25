# Collection diagnostics

Set `COLLECTION_DIAGNOSTICS_ENABLED=true` on the UI server to enable anonymous
aggregate counts for public collection pages. The default is off. Restart the
server after changing the setting and reload the page. This switch is independent
of the authenticated product analytics exporter. It adds no events to that queue.

The browser sends only an allowed milestone name to the same origin, without
cookies, authorization, referrer, body, collection slug or account identifier.
Do Not Track and Global Privacy Control suppress reporting. Standard network
metadata may still reach the web server. Keep access logs for this path disabled
if the deployment would otherwise record client addresses.

Look for `collection_milestones` in local UI process logs. Each line covers up
to one minute for one process. Sum values across lines and replicas. The client
sends at most 32 events per mounted page and each counter saturates at 100,000
per window. Partial windows can disappear on restart. Clients can report
inaccurate counts. These are events, not distinct users or linked conversions.

- `opened` and `returned` distinguish a guest opening without progress from a
  guest returning with saved steps. `closed` means guest access was unavailable,
  including rate limiting or a login requirement. It does not count abandonment.
- `first_step` and `fifth_step` count accepted guest milestones.
- `account_opened` is an authenticated visit without a recent sign-in handoff.
  After successful OTP or callback login, `new_account` estimates first sign-in
  when email confirmation and last login are less than two seconds apart.
  `login` means a larger interval and `signed_in` means unavailable timestamps.
  The handoff is consumed once in memory and expires after two minutes.
- `initial_setup`, `existing_setup`, `first_account_step` and `daily_limit` cover
  the continuation in training. Setup state is independent of account age.

Use the existing billing webhook's confirmed `transaction.completed` records
for purchase totals. These counters intentionally cannot attribute a purchase to
a particular collection, visit or user.
