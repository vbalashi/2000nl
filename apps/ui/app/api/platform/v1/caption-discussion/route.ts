import type { NextRequest } from "next/server";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { jsonNoStore, platformCorsPreflight, withPlatformCors } from "@/lib/platform/serverSupabase";
import { withSelectionAllowance } from "@/lib/platform/assistantAccess";
import { assistantLibrarySearch } from "@/lib/platform/assistantLibrarySearch";
import { assistantJsonCompletion } from "@/lib/platform/clarifySelection";
import { discussCaption, validDiscussion } from "@/lib/platform/captionDiscussion";
import { selectableDictionaries } from "@/app/api/library/card-assistant/dictionarySearch";

export const runtime = "nodejs";
export const OPTIONS = platformCorsPreflight;

export async function POST(request: NextRequest) {
  const parsed = await readBoundedJson(request, 65536);
  const input = "body" in parsed ? parsed.body : null;
  if (!validDiscussion(input)) return withPlatformCors(request, jsonNoStore({ error: "invalid_discussion" }, 400));
  return withPlatformCors(request, await withSelectionAllowance(request, async auth => {
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(42000)]);
      const lookup = async (query: string) => {
        const language = input.clip.language;
        const ids = (await selectableDictionaries(auth, language, signal)).map(row => row.id);
        if (!ids.length) return [];
        const search = assistantLibrarySearch(auth.user.id, language, { dictionaryIds: ids }, signal, 5);
        const result = await search(query, "headwords", true);
        if (result instanceof Response) throw Error("search_failed");
        return result.hits.filter(hit => ids.includes(hit.dictionaryId))
          .slice(0, 5).map(hit => ({ word: hit.word, definition: hit.definition.slice(0, 450) }));
      };
      const message = await discussCaption(input, assistantJsonCompletion(signal), input.followUp ? lookup : undefined);
      return jsonNoStore({ message });
    } catch {
      return jsonNoStore({ error: "discussion_unavailable" }, 503);
    }
  }));
}
