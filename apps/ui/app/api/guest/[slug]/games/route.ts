import type { NextRequest } from "next/server";
import { getAccessPolicy } from "@/lib/accessPolicyServer";
import { getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { defaultSessionLength } from "@/lib/preferences/sessionLength";
import {
  admitTrial,
  Context,
  loginRequired,
  trialIdentity,
  trialResponse,
  validSlug,
} from "@/lib/guest/trial";

export const dynamic = "force-dynamic";

async function handle(request: NextRequest, context: Context) {
  const { slug } = await context.params;
  if (!validSlug.test(slug)) return jsonNoStore({ error: "not_found" }, 404);
  const identity = trialIdentity(request);
  if (!identity.existing) return loginRequired();
  if (!admitTrial(request, identity.digest)) return jsonNoStore({ error: "rate_limited" }, 429);
  try {
    if (!(await getAccessPolicy()).guestsEnabled) return loginRequired();
    let step: number | null = null;
    let card: string | null = null;
    if (request.method === "POST") {
      if (
        request.headers.get("sec-fetch-site") === "cross-site" ||
        !request.headers.get("content-type")?.startsWith("application/json")
      )
        return jsonNoStore({ error: "bad_request" }, 400);
      const parsed = await readBoundedJson(request, 512);
      const body = "body" in parsed ? (parsed.body as Record<string, unknown>) : null;
      if (
        !body ||
        Object.keys(body).length !== 2 ||
        typeof body.step !== "number" ||
        !Number.isInteger(body.step) ||
        body.step < 1 ||
        body.step > 2147483647 ||
        typeof body.cardId !== "string" ||
        !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(body.cardId)
      )
        return jsonNoStore({ error: "invalid_answer" }, 400);
      step = body.step;
      card = body.cardId;
    }
    const service = getPlatformServiceSupabase();
    if (service instanceof Response) return loginRequired();
    const { data, error } = await service.supabase.rpc("guest_game", {
      p_slug: slug,
      p_digest: identity.digest,
      p_step: step,
      p_card: card,
      p_size: defaultSessionLength,
    });
    if (error || !data) return loginRequired();
    if (!data.error && !step && request.nextUrl.searchParams.get("summary") === "1") {
      return jsonNoStore({ allowance: data.allowance });
    }
    return trialResponse(data);
  } catch {
    return loginRequired();
  }
}

export { handle as GET, handle as POST };
