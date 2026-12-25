import { createHash, randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { jsonNoStore } from "@/lib/platform/serverSupabase";

export type Context = { params: Promise<{ slug: string }> };
export const validSlug = /^[a-z0-9][a-z0-9-]{0,99}$/;
export const loginRequired = () => jsonNoStore({ error: "login_required" }, 401);
export const cookieName = "nl_trial";

// Never rotate the anonymous allowance halfway through the next study day.
export function guestDayEnd(now = new Date()) {
  const end = new Date(now);
  end.setUTCHours(4, 0, 0, 0);
  if (end <= now) end.setUTCDate(end.getUTCDate() + 1);
  return end;
}

export function trialIdentity(request: NextRequest) {
  const cookie = request.cookies.get(cookieName)?.value;
  const existing = !!cookie && /^[0-9a-f]{64}$/.test(cookie);
  const token = existing ? cookie : randomBytes(32).toString("hex");
  return { existing, token, digest: createHash("sha256").update(token).digest("hex") };
}

// Bound both requests and bucket memory on each replica, ahead of any RPC.
// This is a soft trial cap, independent of account exercise admission.
let reset = 0;
let requests = 0;
const buckets = new Map<string, number>();
export function admitTrial(request: NextRequest, digest: string) {
  const now = Date.now();
  if (reset <= now) {
    reset = now + 60_000;
    requests = 0;
    buckets.clear();
  }
  if (++requests > 3000) return false;
  const address = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",").at(-1);
  const key = address?.trim().slice(0, 64) || digest;
  const count = (buckets.get(key) ?? 0) + 1;
  buckets.set(key, count);
  return count <= 120;
}

export function trialResponse(data: { error?: string }) {
  if (data?.error === "login_required") return loginRequired();
  if (data?.error === "not_found") return jsonNoStore(data, 404);
  if (data?.error === "stale_step") return jsonNoStore(data, 409);
  if (!data || data.error) return jsonNoStore({ error: "unavailable" }, 503);
  return jsonNoStore(data);
}
