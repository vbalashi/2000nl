import { createHash, createHmac } from "node:crypto";
import type { NextRequest } from "next/server";
import { admitTrial, cookieName, guestDayEnd, trialIdentity } from "@/lib/guest/trial";
import { getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";

// A new anonymous session must not inherit the signed-out learner's progress.
// Only a retired trial can be exchanged, with its remaining daily allowance.
export async function POST(request: NextRequest) {
  if (request.headers.get("sec-fetch-site") !== "same-origin" ||
      request.headers.get("x-guest-action") !== "sign-out") return jsonNoStore({}, 403);
  const identity = trialIdentity(request);
  if (!identity.existing) return jsonNoStore({});
  if (!admitTrial(request, identity.digest)) return jsonNoStore({}, 429);
  const service = getPlatformServiceSupabase();
  if (service instanceof Response) return service;
  // A retry after a lost Set-Cookie must request the same successor. Only
  // the server can derive it, and SQL still checks that it is unclaimed.
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_KEY;
  if (!key) return jsonNoStore({}, 503);
  const token = createHmac("sha256", key).update("guest-restart:v1:").update(identity.token).digest("hex");
  const { data, error } = await service.supabase.rpc("guest_restart_trial", {
    p_previous: identity.digest,
    p_next: createHash("sha256").update(token).digest("hex"),
  });
  if (error || !data) return jsonNoStore({}, 503);
  const response = jsonNoStore({});
  if (data.restarted) {
    const maxAge = Math.ceil((Date.parse(data.expiresAt) - Date.now()) / 1000);
    if (!Number.isFinite(maxAge) || maxAge <= 0) return jsonNoStore({}, 503);
    response.cookies.set(cookieName, token, {
      httpOnly: true, sameSite: "lax", path: "/api", expires: new Date(Math.min(Date.parse(data.expiresAt), guestDayEnd().getTime())),
      secure: request.nextUrl.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https",
    });
  }
  return response;
}
