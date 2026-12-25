# Paddle Sandbox billing

The Sandbox checkout can project verified payments into a test-only Premium entitlement. It currently exposes this state in **Settings → Billing & subscriptions** and uses it to exercise the server gate for the personal card assistant. Existing manual tiers are independent. The runtime supports test billing in staging. Live billing requires a separate rollout.

To qualify a test instance:

1. Apply the fresh-install database baseline to a disposable database with the application roles and Auth schema. Run `db/sandbox/paddle-billing.test.sql` on the same instance. The test rolls back its data.
2. As the operator of the disposable instance, opt into commercial policy with `select public.set_access_policy('{"commercialEnabled":true}'::jsonb, 'Qualify Sandbox checkout');`. Fresh installs start with commerce disabled.
3. Configure the Sandbox catalog and transaction credentials, `DEPLOYMENT_ENV=staging`, `PADDLE_SANDBOX_FULFILLMENT_ENABLED=true` and a Sandbox notification signature secret. The live deployment environment rejects Sandbox webhook requests.
4. Set the notification URL to `/api/billing/sandbox/webhook` on the isolated instance. Subscribe to `transaction.completed`, `subscription.created`, `subscription.updated`, `subscription.canceled`, `adjustment.created`, and `adjustment.updated`. Find the exact checkout account and price IDs in its server configuration.
5. Create a new checkout through the server after enabling notifications. Checkouts created earlier have no durable account binding and cannot grant this entitlement. Use a synthetic buyer and the provider's test card.

For an isolated simulation run, enable `PADDLE_SANDBOX_SIMULATIONS_ENABLED=true` and use a destination that accepts simulation traffic. Keep the switch off on a persistent environment.

A completed matching transaction activates its paid period. A renewal extends access only for another completed recurring transaction. A scheduled cancellation preserves paid access up to its effective time. An effective cancellation or full approved refund removes the applicable paid access. Pending refunds leave access as is. Approved refunds revoke the applicable period when their distinct, same-currency amounts cover the original payment. This accounts for Paddle representing full line-item refunds as partial adjustments. A refund for an older payment preserves any other currently valid paid period. Dates are evaluated at read time, including expiry without a later event. Duplicate deliveries and delayed active updates cannot re-apply a refunded payment or remove a terminal cancellation.

The server verifies the signature on the original body and stores a bounded set of normalized facts with event identity. It does not persist raw payloads or card details. The access RPC derives the account from the authenticated session. The browser's checkout success screen is never an entitlement grant. Disabling new checkout keeps webhook intake and entitlement reads active. Managed live rollback still requires separate qualification.

See [Paddle signatures](https://developer.paddle.com/webhooks/signature-verification/), [renewal events](https://developer.paddle.com/webhooks/simulator/subscription-renewed/), and [refund approval events](https://developer.paddle.com/webhooks/adjustments/adjustment-updated/).

In Settings → Billing & subscriptions, Dilum displays the verified plan and payment or end date. The provider's current subscription supplies the next billing date. Paid access still comes from signed payment events. The server uses `PADDLE_SANDBOX_PORTAL_API_KEY` with only `subscription.read` and `customer_portal_session.write`. For every action it derives the subscription from the authenticated account, retrieves the Paddle customer ID and opens a fresh, uncached Sandbox portal link. The browser supplies only the intended action. Portal links and their tokens are never persisted by Dilum. The portal handles card details, invoices and cancellation confirmation.

The Playwright billing and onboarding scenarios use browser fixtures for Paddle. To exercise those scenarios, opt in on your disposable local database as shown above and start the app with that database. For the onboarding scenarios, use the app feature settings from the `test:onboarding:browser` script. From `apps/ui`, run:

```sh
PLAYWRIGHT_BASE_URL=http://127.0.0.1:3100 PLAYWRIGHT_COMMERCIAL_POLICY=true \
  npx playwright test billing-settings.spec.ts onboarding-live.spec.ts --browser=chromium
```

The browser tests do not require Paddle credentials. The Playwright flag selects the scenarios. The database controls application behavior.
