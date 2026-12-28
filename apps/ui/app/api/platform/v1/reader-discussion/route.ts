import type { NextRequest } from "next/server";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { jsonNoStore, platformCorsPreflight, withPlatformCors } from "@/lib/platform/serverSupabase";
import { withReaderAllowance } from "@/lib/platform/assistantAccess";
import { assistantJsonCompletion } from "@/lib/platform/clarifySelection";
import { discussReading, validReaderDiscussion } from "@/lib/platform/readerDiscussion";

export const runtime = "nodejs";
export const OPTIONS = platformCorsPreflight;

export async function POST(request: NextRequest) {
  const parsed = await readBoundedJson(request, 65536);
  const input = "body" in parsed ? parsed.body : null;
  if (!validReaderDiscussion(input)) return withPlatformCors(request, jsonNoStore({ error: "invalid_discussion" }, 400));
  return withPlatformCors(request, await withReaderAllowance(request, async () => {
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(42000)]);
      const answer = await discussReading(input, assistantJsonCompletion(signal));
      return answer.outOfScope
        ? jsonNoStore({ error: "outside_reading" }, 422)
        : jsonNoStore(answer);
    } catch {
      return jsonNoStore({ error: "discussion_unavailable" }, 503);
    }
  }));
}
