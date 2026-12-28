import { modelRequest } from "@/lib/providers/modelRequest";
import { NextRequest } from "next/server";
import { isPontixClient, requireContextTranslation } from "@/lib/platform/translationAccess";
import {
  getAuthenticatedSupabase,
  jsonNoStore,
  platformCorsPreflight,
  requirePlatformScope,
  withPlatformCors,
} from "@/lib/platform/serverSupabase";
import {
  draftGeneratedUserDictionaryEntry,
  type GeneratedEntryDraftBody,
} from "@/lib/platform/generatedEntryDraftService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export function OPTIONS(request: NextRequest) {
  return platformCorsPreflight(request);
}

async function readJson(request: NextRequest): Promise<GeneratedEntryDraftBody | null> {
  try {
    return (await request.json()) as GeneratedEntryDraftBody;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  const reply = (payload: unknown, status = 200) =>
    withPlatformCors(request, jsonNoStore(payload, status));

  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) {
    return withPlatformCors(request, auth);
  }
  return modelRequest(auth, "article", async () => {
    const scopeError = requirePlatformScope(auth, "platform:write");
    if (scopeError) return withPlatformCors(request, scopeError);

    if (isPontixClient(auth.principal)) {
      const denied = await requireContextTranslation(auth.user.id);
      if (denied) return withPlatformCors(request, denied);
    }
    const body = await readJson(request);
    const result = await draftGeneratedUserDictionaryEntry(auth, body);
    return reply(result.payload, result.status);
  });
}
