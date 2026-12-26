import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { WordsKnownRequest } from "@/lib/platform/wordsKnownClient";

const send = vi.fn();
vi.mock("@/lib/preferences/accountRequest", () => ({ authenticatedAccountRequest: send }));
const { prepareWordsKnown, readMeaningKnowledge, wordsKnownReceipt } = await import("@/lib/platform/wordsKnownClient");
const planId = "a0000000-0000-4000-8000-000000000001";
const id = "a0000000-0000-4000-8000-000000000002";
const input: WordsKnownRequest = {
  groups: [], all: true, category: "browse", query: "", language: "nl", dictionaryIds: null,
  filters: { parts: [], article: null }, directions: ["word-to-definition"], action: "mark",
};
const result = {
  planId, articleCount: 1, meaningCount: 2, knownBefore: 1, knownInDirection: 1, knownAfter: 1,
  protectedDirectionCount: 0, changedMeaningCount: 1, changedDirectionCount: 1,
};
const endpoint = "/api/library/bulk-known";
beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.useRealTimers());

test("preserves the account and direction, and never accepts a receipt as a preview", async () => {
  const preview = { ...result, status: "preview" };
  send.mockResolvedValueOnce(Response.json(preview));
  expect(await prepareWordsKnown("owner", input)).toEqual(preview);
  expect(send).toHaveBeenCalledWith(endpoint, "owner", expect.objectContaining({ method: "POST", body: JSON.stringify(input) }));
  send.mockResolvedValueOnce(Response.json({ ...result, status: "committed" }));
  await expect(prepareWordsKnown("owner", input)).rejects.toThrow("bulk_unavailable");
});

test.each([[409, "selection_changed"], [422, "selection_too_broad"], [404, "selection_unavailable"], [503, "bulk_unavailable"]])(
  "maps HTTP %s to a bounded error", async (status, error) => {
    send.mockResolvedValueOnce(new Response(null, { status }));
    await expect(prepareWordsKnown("owner", input)).rejects.toThrow(error);
  },
);

test("timeout settles even during a session lookup and recovery reads the original plan without replaying it", async () => {
  vi.useFakeTimers();
  send.mockReturnValueOnce(new Promise(() => {}));
  const pending = wordsKnownReceipt("owner", planId, "confirm");
  const rejection = expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await vi.advanceTimersByTimeAsync(30_000);
  await rejection;
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][2].signal.aborted).toBe(true);
  expect(send.mock.calls[0][2]).toMatchObject({ method: "PUT", body: JSON.stringify({ planId }) });
  send.mockResolvedValueOnce(Response.json({ ...result, status: "committed" }));
  expect((await wordsKnownReceipt("owner", planId, "read")).status).toBe("committed");
  expect(send).toHaveBeenLastCalledWith(endpoint + "?planId=" + planId, "owner", expect.objectContaining({ method: "GET", body: undefined }));
  expect(vi.getTimerCount()).toBe(0);
});

test("cancel aborts in-flight reads and prevents new requests", async () => {
  const controller = new AbortController();
  send.mockReturnValueOnce(new Promise(() => {}));
  const pending = prepareWordsKnown("owner", input, controller.signal);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(send.mock.calls[0][2].signal.aborted).toBe(true);
  await expect(prepareWordsKnown("owner", input, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(send).toHaveBeenCalledTimes(1);
});

test("Undo uses the original plan and refuses unrelated receipts", async () => {
  send.mockResolvedValueOnce(Response.json({ ...result, status: "committed" }));
  await expect(wordsKnownReceipt("owner", planId, "undo")).rejects.toThrow("bulk_unavailable");
  send.mockResolvedValueOnce(Response.json({ ...result, status: "undone", planId: id }));
  await expect(wordsKnownReceipt("owner", planId, "undo")).rejects.toThrow("bulk_unavailable");
  expect(send).toHaveBeenCalledWith(endpoint, "owner", expect.objectContaining({ method: "DELETE", body: JSON.stringify({ planId }) }));
  send.mockResolvedValueOnce(Response.json({ ...result, status: "undone", changedDirectionCount: 0, changedMeaningCount: 0 }));
  expect(await wordsKnownReceipt("owner", planId, "undo")).toMatchObject({ status: "undone", changedMeaningCount: 0 });
});

test("badge reads deduplicate and batch exact senses without treating unavailable entries as unknown words", async () => {
  const ids = Array.from({ length: 501 }, (_, i) => id.slice(0, -4) + String(i).padStart(4, "0"));
  send.mockResolvedValueOnce(Response.json([{ id: ids[0], known: true, learningId: id }]))
    .mockResolvedValueOnce(Response.json([{ id: ids[500], known: true, learningId: id }]));
  const map = await readMeaningKnowledge("owner", [...ids, ids[0]], "nl");
  expect(map.size).toBe(2);
  expect(map.get(ids[0])).toEqual({ known: true, learningId: id });
  expect(map.get(ids[500])).toEqual(map.get(ids[0]));
  expect(map.has(ids[1])).toBe(false);
  expect(send).toHaveBeenCalledTimes(2);
  expect(JSON.parse(send.mock.calls[1][2].body)).toEqual({ entryIds: [ids[500]], language: "nl" });
  send.mockResolvedValueOnce(Response.json([{ id: planId, known: false, learningId: id }]));
  await expect(readMeaningKnowledge("owner", [id], "nl")).rejects.toThrow("bulk_unavailable");
});
