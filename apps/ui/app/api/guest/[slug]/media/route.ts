import { isDeepStrictEqual } from "node:util";
import { NextRequest } from "next/server";
import { getAccessPolicy } from "@/lib/accessPolicyServer";
import { resolvePreparedDictionaryAudio } from "@/lib/audio/preparedDictionaryAudio";
import { resolveCachedGuestTranslation, type CachedGuestTranslation } from "@/lib/guest/cachedTranslation";
import { admitTrial, type Context, loginRequired, trialIdentity, validSlug } from "@/lib/guest/trial";
import { getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import languages from "@/lib/languages/languageCatalog.json";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const validCardId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const mediaDeadlineMs = 8_000;
const languageCodes = new Set(languages.map(item => item.code));
const notFound = () => jsonNoStore({ error: "not_found" }, 404);
const unavailable = () => jsonNoStore({ error: "unavailable" }, 503);

type AudioSource = {
  entryId: string;
  dictionarySlug: string;
  sourceEntryKey: string;
  headword: string;
  language: string;
  contentVersion: string | number;
};

export async function GET(request: NextRequest, context: Context) {
  const { slug } = await context.params;
  if (!validSlug.test(slug)) return notFound();

  const query = request.nextUrl.searchParams;
  const cardId = query.get("cardId");
  const language = query.get("language");
  if (!cardId || !validCardId.test(cardId) || (language !== null && !languageCodes.has(language)) ||
    query.getAll("cardId").length !== 1 || query.getAll("language").length > 1 ||
    [...query.keys()].some(key => key !== "cardId" && key !== "language")) {
    return jsonNoStore({ error: "bad_request" }, 400);
  }

  const identity = trialIdentity(request);
  if (!identity.existing) return loginRequired();
  if (!admitTrial(request, identity.digest)) return jsonNoStore({ error: "rate_limited" }, 429);
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(mediaDeadlineMs)]);
    if (!(await getAccessPolicy(signal)).guestsEnabled) return loginRequired();
    const service = getPlatformServiceSupabase();
    if (service instanceof Response) return unavailable();
    const read = () => service.supabase.rpc("guest_collection_media", {
      p_slug: slug,
      p_digest: identity.digest,
      p_card: cardId,
      p_language: language,
    }).abortSignal(signal);
    const first = await read();
    if (first.error) return unavailable();
    if (!first.data) return notFound();

    if (language !== null) {
      const result = await resolveCachedGuestTranslation(first.data as CachedGuestTranslation, language);
      if (!result) return notFound();

      // The final scoped read must still authorize exactly the source and artifact used.
      const latest = await read();
      if (latest.error) return unavailable();
      return isDeepStrictEqual(first.data, latest.data) ? jsonNoStore(result) : notFound();
    }

    const source = first.data as AudioSource;
    const recording = await resolvePreparedDictionaryAudio({
      id: source.entryId,
      dictionary_slug: source.dictionarySlug,
      language_code: source.language,
      headword: source.headword,
      raw: { _source: { source_entry_key: source.sourceEntryKey } },
    }, source.headword).catch(() => null);
    if (!recording) return notFound();

    // Publication, access and source identity must still match after file I/O.
    const latest = await read();
    if (latest.error) return unavailable();
    const current = latest.data as AudioSource | null;
    if (!current || current.entryId !== source.entryId || current.dictionarySlug !== source.dictionarySlug ||
      current.language !== source.language || current.sourceEntryKey !== source.sourceEntryKey ||
      current.headword !== source.headword || current.contentVersion !== source.contentVersion) return notFound();

    return new Response(new Uint8Array(recording.audio), {
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return unavailable();
  }
}
