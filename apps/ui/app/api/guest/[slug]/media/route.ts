import { isDeepStrictEqual } from "node:util";
import { NextRequest } from "next/server";
import { getAccessPolicy } from "@/lib/accessPolicyServer";
import { resolvePreparedDictionaryAudio } from "@/lib/audio/preparedDictionaryAudio";
import { resolveCachedGuestTranslation, type CachedGuestTranslation } from "@/lib/guest/cachedTranslation";
import { admitTrial, type Context, loginRequired, trialIdentity, validSlug } from "@/lib/guest/trial";
import { semanticTerm } from "@/lib/platform/projections/senseCardV2";
import { readTrainingScenes, sceneBinding } from "@/lib/platform/trainingScenes";
import { getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import languages from "@/lib/languages/languageCatalog.json";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const validCardId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const mediaDeadlineMs = 8_000;
const languageCodes = new Set(languages.map(item => item.code));
const notFound = () => jsonNoStore({ error: "not_found" }, 404);
const unavailable = () => jsonNoStore({ error: "unavailable" }, 503);

type CardSource = {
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
  const kind = query.get("kind");
  if ((kind !== null && (kind !== "details" || language !== null)) ||
    !cardId || !validCardId.test(cardId) || (language !== null && !languageCodes.has(language)) ||
    query.getAll("cardId").length !== 1 || query.getAll("language").length > 1 || query.getAll("kind").length > 1 ||
    [...query.keys()].some(key => key !== "cardId" && key !== "language" && key !== "kind")) {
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

    const source = first.data as CardSource;
    const entry = {
      id: source.entryId,
      dictionary_slug: source.dictionarySlug,
      language_code: source.language,
      headword: source.headword,
      raw: { _source: { source_entry_key: source.sourceEntryKey } },
    };
    if (kind === "details") {
      // The scoped RPC supplies the entry ID and version. The browser cannot
      // request metadata for any other dictionary entry.
      const [metadata, scenes] = await Promise.all([
        service.supabase.from("word_entries").select("part_of_speech")
          .eq("id", source.entryId).eq("content_version", source.contentVersion)
          .is("archived_at", null).abortSignal(signal).maybeSingle(),
        readTrainingScenes(),
      ]);
      if (metadata.error) return unavailable();
      if (!metadata.data) return notFound();
      const latest = await read();
      if (latest.error) return unavailable();
      if (!isDeepStrictEqual(first.data, latest.data)) return notFound();
      return jsonNoStore({
        ...(metadata.data.part_of_speech ? { partOfSpeech: semanticTerm("part-of-speech", metadata.data.part_of_speech) } : {}),
        ...(scenes ? { illustration: sceneBinding(entry, scenes) } : {}),
      });
    }

    const recording = await resolvePreparedDictionaryAudio(entry, source.headword).catch(() => null);
    if (!recording) return notFound();

    // Publication, access and source identity must still match after file I/O.
    const latest = await read();
    if (latest.error) return unavailable();
    const current = latest.data as CardSource | null;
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
