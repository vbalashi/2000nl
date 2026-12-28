import { enforceAudioFilmsTranslationAccess, isAudioFilmsTranslationClient, readTranslationAccess } from "@/lib/platform/translationAccess";
import { getAuthenticatedSupabase, jsonNoStore, platformCorsPreflight, withPlatformCors } from "@/lib/platform/serverSupabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const OPTIONS = platformCorsPreflight;

export async function GET(request: Request) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return withPlatformCors(request, auth);
  const { principal } = auth;
  if (!isAudioFilmsTranslationClient(principal)
      || !principal.scopes.has("platform:read") || !principal.scopes.has("platform:write")) {
    return withPlatformCors(request, jsonNoStore({ error: "insufficient_scope" }, 403));
  }
  const accountId = auth.user.id;
  const access = enforceAudioFilmsTranslationAccess(principal)
    ? await readTranslationAccess(accountId)
    : { commercialEnabled: false, contextTranslation: "allowed" };
  if (access instanceof Response) return withPlatformCors(request, access);
  const { commercialEnabled, contextTranslation } = access;
  return withPlatformCors(request, jsonNoStore({ commercialEnabled, contextTranslation, accountId }));
}
