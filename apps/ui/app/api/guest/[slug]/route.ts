import { queueJourney } from "@/lib/analytics/journeyServer";
import { NextRequest } from "next/server";
import { getAccessPolicy } from "@/lib/accessPolicyServer";
import { getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { admitTrial, Context, cookieName, guestDayEnd, loginRequired, trialIdentity, trialResponse, validSlug } from "@/lib/guest/trial";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function handle(request: NextRequest, context: Context) {
  const { slug } = await context.params;
  if (!validSlug.test(slug)) return jsonNoStore({ error: "not_found" }, 404);
  const identity = trialIdentity(request);
  if (!admitTrial(request, identity.digest)) return jsonNoStore({ error: "rate_limited" }, 429);
  try {
    if (!(await getAccessPolicy()).guestsEnabled) return loginRequired();
    const write = request.method === "POST";
    let answer = null;
    if (write) {
      if (!identity.existing) return loginRequired();
      if (!request.headers.get("content-type")?.startsWith("application/json") ||
          request.headers.get("sec-fetch-site") === "cross-site" ||
          Number(request.headers.get("content-length")) > 512)
        return jsonNoStore({ error: "bad_request" }, 400);
      const parsed = await readBoundedJson(request, 512);
      if (!("body" in parsed)) return jsonNoStore({ error: "bad_request" }, 400);
      answer = parsed.body as { rating: number; step: number; cardId: string } | null;
      if (!answer || !Number.isInteger(answer.rating) || answer.rating < 0 || answer.rating > 4 ||
          !Number.isInteger(answer.step) || answer.step < 1 || answer.step > 2147483647 ||
          typeof answer.cardId !== "string" ||
          !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(answer.cardId))
        return jsonNoStore({ error: "invalid_answer" }, 400);
    }
    const service = getPlatformServiceSupabase();
    if (service instanceof Response) return loginRequired();
    const { data, error } = await service.supabase.rpc("guest_trial", {
      p_slug: slug, p_digest: identity.digest, p_step: answer?.step ?? null,
      p_card: answer?.cardId ?? null, p_rating: answer?.rating ?? null,
    });
    if (error || !data) return loginRequired();
    // The overview lists approved publications without downloading their words.
    if (!write && !data.error && request.nextUrl.searchParams.get("catalog") === "1") {
      const index = await service.supabase.rpc("guest_library", {
        p_digest: identity.digest, p_slug: null,
      });
      if (index.error || !index.data) return loginRequired();
      if (index.data.error) return trialResponse(index.data);
      data.collections = index.data.collections;
    }
    const response = trialResponse(data);
    if (response.ok && answer && data.completed === answer.step) queueJourney(request, data);
    if (response.ok && !identity.existing) {
      response.cookies.set(cookieName, identity.token, {
        httpOnly: true, sameSite: "lax", path: "/api", expires: guestDayEnd(),
        secure: request.nextUrl.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https",
      });
    }
    return response;
  } catch {
    return loginRequired();
  }
}

export { handle as GET, handle as POST };
