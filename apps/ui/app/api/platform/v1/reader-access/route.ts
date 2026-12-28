import { readerWordLimit } from "@/lib/platform/readerLimits";
import { canDiscussReading, readTranslationAccess } from "@/lib/platform/translationAccess";
import { getAuthenticatedSupabase, jsonNoStore, platformCorsPreflight, withPlatformCors } from "@/lib/platform/serverSupabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const OPTIONS = platformCorsPreflight;

export async function GET(request: Request) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return withPlatformCors(request, auth);
  if (!canDiscussReading(auth.principal)) {
    return withPlatformCors(request, jsonNoStore({ error: "insufficient_scope" }, 403));
  }
  const access = await readTranslationAccess(auth.user.id);
  return withPlatformCors(request, access instanceof Response ? access : jsonNoStore({ ...access, alignmentWordLimit: await readerWordLimit(auth.user.id) }));
}
