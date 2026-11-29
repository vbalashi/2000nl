import type { SupabaseClient } from "@supabase/supabase-js";
import { liveFulfillmentEnabled } from "./paddleLiveWebhook";

export type LiveAccess = { active: false } | {
  active: true;
  plan: "month" | "year";
  validUntil: string;
  endsAfterCancel: boolean;
};

export const liveSubscriptionId = /^sub_[a-z0-9]{26}$/;

export async function readLiveBillingAccess(supabase: SupabaseClient): Promise<{
  access: LiveAccess;
  subscriptionId: string | null;
}> {
  if (!liveFulfillmentEnabled(process.env)) return { access: { active: false }, subscriptionId: null };
  const { data, error } = await supabase.rpc("read_paddle_live_access");
  if (error) throw new Error("live_access_unavailable");
  const subscriptionId = typeof data?.subscriptionId === "string" && liveSubscriptionId.test(data.subscriptionId)
    ? data.subscriptionId : null;
  if (data?.active === false) return { access: { active: false }, subscriptionId };
  if (data?.active !== true || (data.plan !== "month" && data.plan !== "year") ||
    typeof data.validUntil !== "string" || !Number.isFinite(Date.parse(data.validUntil)) ||
    typeof data.endsAfterCancel !== "boolean") throw new Error("live_access_unavailable");
  return {
    access: { active: true, plan: data.plan, validUntil: data.validUntil, endsAfterCancel: data.endsAfterCancel },
    subscriptionId,
  };
}

export async function readLiveAccess(supabase: SupabaseClient): Promise<LiveAccess> {
  return (await readLiveBillingAccess(supabase)).access;
}
