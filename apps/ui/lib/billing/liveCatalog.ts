import { billingRehearsalUser } from "./billingRehearsal";

/** Public checkout data only. This does not enable live fulfillment. */
export type LiveCatalog = {
  clientToken: string;
  sandbox?: true;
  prices: { month: string; year: string };
};

export function readLivePrices(env: Readonly<Record<string, string | undefined>>): LiveCatalog["prices"] | null {
  const rehearsal = billingRehearsalUser(env);
  const month = rehearsal ? env.PADDLE_REHEARSAL_MONTHLY_PRICE_ID : env.PADDLE_LIVE_MONTHLY_PRICE_ID;
  const year = rehearsal ? env.PADDLE_REHEARSAL_YEARLY_PRICE_ID : env.PADDLE_LIVE_YEARLY_PRICE_ID;
  const priceId = /^pri_[a-z0-9]{26}$/;
  if (rehearsal && [env.PADDLE_SANDBOX_MONTHLY_PRICE_ID, env.PADDLE_SANDBOX_YEARLY_PRICE_ID]
    .some(existing => existing && (existing === month || existing === year))) return null;
  if (!month || !year || month === year || !priceId.test(month) || !priceId.test(year)) return null;
  return { month, year };
}

/** Fail closed unless the operator explicitly enables production checkout. */
export function readLiveCatalog(env: Readonly<Record<string, string | undefined>>): LiveCatalog | null {
  if (billingRehearsalUser(env)) {
    if (env.PADDLE_REHEARSAL_CHECKOUT_ENABLED !== "true") return null;
    const clientToken = env.PADDLE_SANDBOX_CLIENT_TOKEN;
    const prices = readLivePrices(env);
    return clientToken && /^test_[a-zA-Z0-9]+$/.test(clientToken) && prices
      ? { clientToken, prices, sandbox: true } : null;
  }
  if (env.DEPLOYMENT_ENV !== "production" || env.PADDLE_LIVE_CHECKOUT_ENABLED !== "true") return null;
  const clientToken = env.PADDLE_LIVE_CLIENT_TOKEN;
  const prices = readLivePrices(env);
  if (!clientToken || !/^live_[a-zA-Z0-9]+$/.test(clientToken) || !prices) return null;
  return { clientToken, prices };
}
