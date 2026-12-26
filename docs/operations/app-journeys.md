# App visits and guest journeys

The optional app channel uses the existing PostHog EU server transport.
It is separate from [account events](../learner-configuration.md) and
[local counters](collection-diagnostics.md). It requires a production deployment,
valid server analytics settings, and explicit `APP_JOURNEY_ANALYTICS_ENABLED=true`.
Leave it off until the notice, retention, privacy choices and deployment are reviewed.
Remove the switch and restart to stop it. Staging and local installs do not send
journeys. Keep the staging account allowlist out of production.

## Reading the numbers

Filter on `environment = production`. The app and its landing site measure
different things. Landing links count clicks even if the app never loads.

| Event | Count and interpretation |
| --- | --- |
| `app_opened` | One mounted home or collection page. Reloads and navigating to another collection count again. Source is landing only for a matching referring origin. Other includes an absent referrer. |
| `guest_opened` | First successful guest collection load per mount. Count unique trials to collapse reloads and switches between collections. |
| `guest_training_started` | Start or resume actually returned a card. |
| `guest_action` | Each selected control, grouped by the fixed `action` names in journey.ts. Includes Start, reveal, Learn, audio, translation, Library, games and prompt choices. |
| `guest_card_accepted` | The practice RPC accepted this step. No preview, conflict, failed write or focus refresh. Step spans collections in this trial and 101 groups later steps. The separate `reached_limit=yes` uses the real remaining allowance, including carryover. |
| `guest_prompt_shown` | Save prompt after step five when another card exists. Compare prompt_save, prompt_continue (also close or Escape) and prompt_back. |
| `guest_signin_opened`, `guest_signin_completed` | Opening sign-in and returning after OTP or provider login. The success marker must still be in memory and the trial cookie present. A return on a different device, delayed admission or an interrupted callback can be missed. Includes existing accounts. |
| `guest_premium_opened` | In-app Premium offer mounted after sign-in from the guest limit. Requires an eligible Free account and a same-tab request made within 30 minutes. This counts the screen, not a loaded price or a purchase. |
| `guest_load_failed` | Failed guest interaction with an existing trial. |
| `daily_limit_viewed`, `premium_offer_viewed`, `premium_clicked`, `limit_back` | Visible training limit, visible upgrade button, upgrade click and explicit return. Split by guest or account. An upgrade click does not establish payment. Leaving does not prove a decision to wait. |

Use an ordered one-day guest funnel from guest_opened through training start
and steps 1, 5, 10, 15 and 20. Check actual limit exposure separately because
limits can change. For sign-in compare all entry points with the step-five
branch. Use unique trials for reach and total events for repeated taps.

## Data boundaries

Guest events use a domain-separated server HMAC of the existing short-lived
trial token. The browser normally retires it at 04:00 UTC and replaces it on
sign-out. The pseudonym does not identify a unique person. Home and collection
openings and signed-in limit interactions use a separate random page scope,
without cookies or account attribution. They cannot be joined to the account
outbox. The Admin audience controls only events attributed to accounts.
Do not count all distinct IDs in this project as people.

The first-party POST accepts only an allowed signal with an expiring signed
page ticket. Card depth comes exclusively from the practice endpoint.
Analytics adds no browser storage. The existing session-scoped sign-in handoff
records the selected action so Premium and Save remain independent.
No user profiles, full URLs, location, content, form
fields, account IDs, trial tokens or authorization headers are sent to PostHog.
Do Not Track and Global Privacy Control suppress these journey reports.
Standard request metadata may reach the app server. Avoid logging request
headers. Delivery runs after the response, has bounded rates and concurrency,
and is best effort. A client may drop or misreport UI signals. A valid ticket
is not proof of a human visit. Do not use these numbers for billing.
