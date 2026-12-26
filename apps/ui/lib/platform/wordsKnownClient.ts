import { authenticatedAccountRequest } from "@/lib/preferences/accountRequest";
import {
  isLibraryId, knowledgeBatchSize, parseMeaningKnowledge, parseWordsKnownResult,
  type MeaningKnowledge, type WordsKnownPreview, type WordsKnownReceipt, type WordsKnownRequest,
} from "./wordsKnown";

export type {
  WordsKnownAction, WordsKnownDirection, WordsKnownPreview, WordsKnownReceipt, WordsKnownRequest,
} from "./wordsKnown";

const endpoint = "/api/library/bulk-known";

// No implicit write retries. An interrupted mutation may have succeeded.
// Recovery reads its original plan and may retry only that same operation.
async function request(
  userId: string, url: string, method: string, body: unknown, signal?: AbortSignal,
): Promise<unknown> {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => controller.abort(), 30_000);
  const send = async () => {
    const response = await authenticatedAccountRequest(url, userId, {
      method, signal: controller.signal, body: JSON.stringify(body),
    });
    if (!response.ok) {
      if (response.status === 409) throw new Error("selection_changed");
      if (response.status === 422) throw new Error("selection_too_broad");
      if (response.status === 404) throw new Error("selection_unavailable");
      throw new Error("bulk_unavailable");
    }
    return response.json();
  };
  // The account lookup before fetch does not itself accept an AbortSignal.
  const interrupted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
  });
  try {
    return await Promise.race([send(), interrupted]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

export async function prepareWordsKnown(
  userId: string, input: WordsKnownRequest, signal?: AbortSignal,
): Promise<WordsKnownPreview> {
  const result = parseWordsKnownResult(await request(userId, endpoint, "POST", input, signal));
  if (result?.status !== "preview") throw new Error("bulk_unavailable");
  return result;
}

export async function wordsKnownReceipt(
  userId: string, planId: string, operation: "read" | "confirm" | "undo", signal?: AbortSignal,
): Promise<WordsKnownReceipt> {
  if (!isLibraryId(planId) || !["read", "confirm", "undo"].includes(operation)) throw new Error("bulk_unavailable");
  const read = operation === "read";
  const method = read ? "GET" : operation === "confirm" ? "PUT" : "DELETE";
  const value = await request(userId, read ? endpoint + "?planId=" + planId : endpoint,
    method, read ? undefined : { planId }, signal);
  const result = parseWordsKnownResult(value);
  if (!result || result.status === "preview" || result.planId !== planId ||
      (operation === "undo" && result.status !== "undone") ||
      (operation === "confirm" && result.status !== "committed" && result.status !== "undone")) throw new Error("bulk_unavailable");
  return result;
}

/** Missing identities have no readable status. Never interpret them as remaining. */
export async function readMeaningKnowledge(
  userId: string, entryIds: readonly string[], language: string, signal?: AbortSignal,
): Promise<Map<string, Omit<MeaningKnowledge, "id">>> {
  const results = new Map<string, Omit<MeaningKnowledge, "id">>();
  const unique = [...new Set(entryIds)];
  for (let offset = 0; offset < unique.length; offset += knowledgeBatchSize) {
    const batch = unique.slice(offset, offset + knowledgeBatchSize);
    const value = await request(userId, "/api/library/meaning-knowledge", "POST", { entryIds: batch, language }, signal);
    const rows = parseMeaningKnowledge(value, batch);
    if (!rows) throw new Error("bulk_unavailable");
    for (const { id, learningId, known } of rows) results.set(id, { learningId, known });
  }
  return results;
}
