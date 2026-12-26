import type { NextRequest } from "next/server";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { jsonNoStore } from "@/lib/platform/serverSupabase";
import { parseIds, readDictionaryQuestions, SelectionLimit } from "../dictionaryReader";
import { parseScope } from "../gameScope";
import { gameAccount } from "../server";

export async function POST(request: NextRequest) {
  const auth = await gameAccount(request);
  if (auth instanceof Response) return auth;
  const parsed = await readBoundedJson(request, 32768);
  const body = "body" in parsed ? parsed.body : null;
  const input = body && typeof body === "object" && "entryIds" in body && Object.keys(body).length === 1
    ? parseIds(body.entryIds) : parseScope(body);
  if (!input) return jsonNoStore({error: "invalid_request"}, 400);
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(18000)]);
    const result = await readDictionaryQuestions(auth, input, signal);
    return jsonNoStore(result);
  } catch (error) {
    return error instanceof SelectionLimit ? jsonNoStore({error: "selection_limit"}, 413)
      : jsonNoStore({error: "library_unavailable"}, 503);
  }
}
