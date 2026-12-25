import type { NextRequest } from "next/server";
import { getAccessPolicy } from "@/lib/accessPolicyServer";
import { getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { admitTrial, type Context, loginRequired, trialIdentity, trialResponse, validSlug } from "@/lib/guest/trial";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: Context) {
  const { slug } = await context.params;
  if (!validSlug.test(slug)) return jsonNoStore({ error: "not_found" }, 404);
  const identity = trialIdentity(request);
  if (!identity.existing) return loginRequired();
  if (!admitTrial(request, identity.digest)) return jsonNoStore({ error: "rate_limited" }, 429);
  try {
    if (!(await getAccessPolicy()).guestsEnabled) return loginRequired();
    const service = getPlatformServiceSupabase();
    if (service instanceof Response) return loginRequired();
    const { data, error } = await service.supabase.rpc("guest_library", {
      p_digest: identity.digest, p_slug: slug,
    });
    if (error || !data) return loginRequired();
    return trialResponse(data);
  } catch {
    return loginRequired();
  }
}
