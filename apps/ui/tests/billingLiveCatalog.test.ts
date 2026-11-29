import { describe, expect, it } from "vitest";
import { readLiveCatalog } from "@/lib/billing/liveCatalog";

const month = "pri_" + "a".repeat(26);
const year = "pri_" + "b".repeat(26);
const env = {
  DEPLOYMENT_ENV: "production",
  PADDLE_LIVE_CHECKOUT_ENABLED: "true",
  PADDLE_LIVE_CLIENT_TOKEN: "live_sample",
  PADDLE_LIVE_MONTHLY_PRICE_ID: month,
  PADDLE_LIVE_YEARLY_PRICE_ID: year,
};

describe("live checkout configuration", () => {
  it("returns only the public token and distinct price IDs", () => {
    expect(readLiveCatalog({ ...env, PADDLE_LIVE_API_KEY: "secret" })).toEqual({
      clientToken: "live_sample", prices: { month, year },
    });
  });

  it.each([
    { DEPLOYMENT_ENV: "staging" },
    { DEPLOYMENT_ENV: "" },
    { PADDLE_LIVE_CHECKOUT_ENABLED: "false" },
    { PADDLE_LIVE_CHECKOUT_ENABLED: "" },
    { PADDLE_LIVE_CLIENT_TOKEN: "test_sample" },
    { PADDLE_LIVE_CLIENT_TOKEN: "pdl_live_apikey_sample" },
    { PADDLE_LIVE_MONTHLY_PRICE_ID: "" },
    { PADDLE_LIVE_YEARLY_PRICE_ID: "invalid" },
    { PADDLE_LIVE_YEARLY_PRICE_ID: month },
  ])("rejects incomplete or mismatched configuration: %o", (overrides) => {
    expect(readLiveCatalog({ ...env, ...overrides })).toBeNull();
  });
});
