// @vitest-environment node
import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/guest/[slug]/media/route";
import { dictionaryMeaningTranslationIdentity } from "@/lib/translation/dictionaryMeaningTranslationIdentity";

const { policy, rpc, rpcSignals, audio, metadata, scenes } = vi.hoisted(() => ({
  policy: vi.fn(), rpc: vi.fn(), rpcSignals: [] as AbortSignal[], audio: vi.fn(),
  metadata: vi.fn(), scenes: vi.fn(),
}));
vi.mock("@/lib/accessPolicyServer", () => ({ getAccessPolicy: policy }));
vi.mock("@/lib/audio/preparedDictionaryAudio", () => ({ resolvePreparedDictionaryAudio: audio }));
vi.mock("@/lib/platform/trainingScenes", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/platform/trainingScenes")>(),
  readTrainingScenes: scenes,
}));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getPlatformServiceSupabase: () => ({
    supabase: {
      from: (table: string) => ({
        select: (columns: string) => {
          const filters: Record<string, unknown> = {};
          const query = {
            eq: (field: string, value: unknown) => { filters[field] = value; return query; },
            is: (field: string, value: unknown) => { filters[field] = value; return query; },
            abortSignal: (signal: AbortSignal) => ({
              maybeSingle: () => metadata(table, columns, filters, signal),
            }),
          };
          return query;
        },
      }),
      rpc: (name: string, args: object) => ({
        abortSignal: (signal: AbortSignal) => {
          rpcSignals.push(signal);
          return rpc(name, args);
        },
      }),
    },
  }),
  jsonNoStore: (data: unknown, status = 200) =>
    NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } }),
}));

const cardId = "586bb195-cfa7-4ea5-9657-bc11d725c46b";
const token = "b".repeat(64);
const context = { params: Promise.resolve({ slug: "sample" }) };
const source = {
  entryId: "cd6d82c9-8ffd-43b0-96e5-048c87301bba",
  dictionarySlug: "synthetic",
  sourceEntryKey: "native-id",
  headword: "ingang",
  language: "nl",
  contentVersion: 3,
};
function request(extra = "", cookie = true) {
  return new NextRequest(`https://example.test/api/guest/sample/media?cardId=${cardId}${extra}`, {
    headers: cookie ? { cookie: "nl_trial=" + token } : {},
  });
}
async function fixture(localSourceOnly = true) {
  const approved = { word: "ingang", definition: "Waar je het gebouw binnengaat.", example: "Ik wacht bij de ingang." };
  const entry = {
    id: source.entryId, headword: approved.word, language_code: "nl",
    raw: {
      meanings: [{ definition: approved.definition, examples: [approved.example, "Deze zin is privé."] }],
      audio_links: { nl: "/audio/synthetic-missing.mp3" },
    },
  };
  const provider = "deepl";
  const identity = await dictionaryMeaningTranslationIdentity({
    wordEntryId: entry.id, word: entry, dbLang: "ru", provider, localSourceOnly,
  });
  const result = { word: "вход", definition: "Место, где входят в здание.", example: "Я жду у входа." };
  const candidate = {
    provider,
    sourceContentRevision: identity.sourceContentRevision,
    sourceFingerprint: identity.fingerprint,
    policyVersion: identity.policyVersion,
    providerRevision: identity.providerRevision,
    overlay: {
      headword: result.word,
      meanings: [{
        definition: result.definition,
        examples: [result.example, "Unpublished translation."],
        note: "Private provider note",
      }],
    },
  };
  return { data: { entry, approved, candidates: [candidate] }, result };
}
beforeEach(() => {
  rpcSignals.length = 0;
  policy.mockReset().mockResolvedValue({ guestsEnabled: true });
  rpc.mockReset().mockResolvedValue({ data: null });
  metadata.mockReset().mockResolvedValue({ data: { part_of_speech: "zn" } });
  scenes.mockReset().mockResolvedValue(null);
  audio.mockReset().mockResolvedValue({ audio: Buffer.from([1, 2, 3]) });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each(["&language=", "&language=invalid-code", "&language=ru&language=en", "&text=phrase", "&cardId=", "&kind=", "&kind=details&kind=details", "&kind=details&language=ru"])(
  "rejects input outside the scoped request contract (%s)",
  async extra => {
    expect((await GET(request(extra), context)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  },
);
it("requires a guest session and applies guest closure before looking up media", async () => {
  expect((await GET(request("", false), context)).status).toBe(401);
  policy.mockResolvedValueOnce({ guestsEnabled: false });
  expect((await GET(request(), context)).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
  expect(audio).not.toHaveBeenCalled();
});
it("fails closed when the card is inaccessible or the RPC fails", async () => {
  expect((await GET(request(), context)).status).toBe(404);
  rpc.mockResolvedValueOnce({ error: { message: "private details" } });
  const unavailable = await GET(request(), context);
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toEqual({ error: "unavailable" });
  expect(audio).not.toHaveBeenCalled();
});
it("returns only translations for the three published fields from a matching ready artifact", async () => {
  const { data, result } = await fixture();
  const fetch = vi.fn().mockRejectedValue(new Error("network disabled"));
  vi.stubGlobal("fetch", fetch);
  rpc.mockResolvedValue({ data });
  const response = await GET(request("&language=ru"), context);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual(result);
  expect(rpc).toHaveBeenNthCalledWith(1, "guest_collection_media", {
    p_slug: "sample",
    p_digest: createHash("sha256").update(token).digest("hex"),
    p_card: cardId,
    p_language: "ru",
  });
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
  expect(policy).toHaveBeenCalledWith(rpcSignals[0]);
  expect(rpcSignals).toHaveLength(2);
  expect(rpcSignals[1]).toBe(rpcSignals[0]);
  expect(fetch).not.toHaveBeenCalled();
  expect(audio).not.toHaveBeenCalled();
});
it("does not substitute an unpublished source example or stale artifact", async () => {
  const { data, result } = await fixture();
  rpc.mockResolvedValue({ data: { ...data, approved: { ...data.approved, example: null } } });
  expect(await (await GET(request("&language=ru"), context)).json()).toEqual({ ...result, example: null });
  data.entry.raw.meanings[0].examples.push("Changed source");
  rpc.mockResolvedValueOnce({ data });
  expect((await GET(request("&language=ru"), context)).status).toBe(404);
});
it("rejects a ready translation of a same-spelled but different sense", async () => {
  const { data } = await fixture();
  rpc.mockResolvedValue({
    data: {
      ...data,
      approved: { ...data.approved, definition: "Geld dat binnenkomt.", example: "De ingang van het geld." },
    },
  });
  const response = await GET(request("&language=ru"), context);
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "not_found" });
  expect(rpc).toHaveBeenCalledTimes(1);
});

it("accepts a producer artifact from a missing audio URL without probing it as a guest", async () => {
  vi.stubEnv("PLATFORM_AUDIO_PUBLIC_ROOT", "");
  vi.stubEnv("PLATFORM_AUDIO_PUBLIC_BASE_URL", "https://guest-media-producer.test");
  // Use a clean simulated server root without an inspectable public/audio directory.
  const cwd = vi.spyOn(process, "cwd").mockReturnValue("/nonexistent-guest-media-test");
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  try {
    const { data, result } = await fixture(false);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://guest-media-producer.test/audio/synthetic-missing.mp3",
      expect.objectContaining({ method: "HEAD" }),
    );
    fetch.mockClear();
    rpc.mockResolvedValue({ data });
    const response = await GET(request("&language=ru"), context);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    cwd.mockRestore();
  }
});
it.each(["revoked", "source", "approval", "cache", "timeout"] as const)(
  "discards a resolved translation when the final read reports %s",
  async changed => {
    const { data } = await fixture();
    const latest = structuredClone(data);
    if (changed === "source") latest.entry.raw.meanings[0].examples.push("Changed source");
    if (changed === "approval") latest.approved.definition = "Changed approved definition";
    if (changed === "cache") latest.candidates[0].overlay.headword = "Changed translation";
    rpc.mockResolvedValueOnce({ data }).mockResolvedValueOnce({
      data: changed === "revoked" ? null : latest,
      error: changed === "timeout" ? { message: "abort" } : null,
    });
    const response = await GET(request("&language=ru"), context);
    expect(response.status).toBe(changed === "timeout" ? 503 : 404);
    expect(await response.text()).not.toContain(data.candidates[0].overlay.headword);
  },
);
it("takes full-source translations only from the published meaning and its exact example", async () => {
  vi.stubEnv("DICTIONARY_TRANSLATION_FULL_SOURCE_ENABLED", "true");
  const { data } = await fixture();
  const definition = "De tweede definitie.";
  const example = "Een voorbeeld van de tweede betekenis.";
  data.entry.raw.meanings.push({ definition, examples: [example] });
  data.approved.definition = definition;
  data.approved.example = example;
  const identity = await dictionaryMeaningTranslationIdentity({
    wordEntryId: data.entry.id, word: data.entry, dbLang: "ru", provider: "deepl", localSourceOnly: true,
  });
  const candidate = data.candidates[0];
  Object.assign(candidate, {
    sourceContentRevision: identity.sourceContentRevision,
    sourceFingerprint: identity.fingerprint,
    policyVersion: identity.policyVersion,
  });
  candidate.overlay.meanings.push({ definition: "Второе определение.", examples: ["Второй пример."], note: "" });
  rpc.mockResolvedValue({ data });
  const response = await GET(request("&language=ru"), context);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ word: null, definition: "Второе определение.", example: "Второй пример." });
});
it("checks legacy ready artifacts against the configured rollback policy", async () => {
  vi.stubEnv("DICTIONARY_TRANSLATION_FULL_SOURCE_ENABLED", "false");
  const { data, result } = await fixture();
  rpc.mockResolvedValue({ data });
  expect(await (await GET(request("&language=ru"), context)).json()).toEqual(result);
  vi.stubEnv("DICTIONARY_TRANSLATION_FULL_SOURCE_ENABLED", "true");
  expect((await GET(request("&language=ru"), context)).status).toBe(404);
});
it("serves prepared word bytes only after rechecking the same authorized source", async () => {
  rpc.mockResolvedValue({ data: source });
  const response = await GET(request(), context);
  expect(audio).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    id: source.entryId,
    dictionary_slug: source.dictionarySlug,
    raw: { _source: { source_entry_key: source.sourceEntryKey } },
  }), source.headword);
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
  expect(response.headers.get("content-type")).toBe("audio/mpeg");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
});
it.each([null, { ...source, sourceEntryKey: "other-native-id" }, { ...source, contentVersion: 4 }])(
  "discards prepared bytes if the source changed after resolution (%j)",
  async latest => {
    rpc.mockResolvedValueOnce({ data: source }).mockResolvedValueOnce({ data: latest });
    expect((await GET(request(), context)).status).toBe(404);
  },
);
it("reports absent or corrupt local audio as unavailable content", async () => {
  rpc.mockResolvedValue({ data: source });
  audio.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("corrupt_prepared_audio"));
  expect((await GET(request(), context)).status).toBe(404);
  expect((await GET(request(), context)).status).toBe(404);
  expect(rpc).toHaveBeenCalledTimes(2);
});

it("projects only the scoped card's part of speech and published scene", async () => {
  const illustration = { src: `/card-scenes/${"a".repeat(64)}.webp`, provider: "owned", status: "accept" };
  scenes.mockResolvedValue({
    dictionarySlug: source.dictionarySlug,
    bindings: {
      [source.sourceEntryKey]: { ...illustration, internalNotes: "private manifest data" },
      other: { ...illustration, src: `/card-scenes/${"b".repeat(64)}.webp` },
    },
  });
  rpc.mockResolvedValue({ data: source });
  const response = await GET(request("&kind=details"), context);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    illustration,
    partOfSpeech: { termId: "part-of-speech.zn", messageKey: "partOfSpeech.zn", sourceValue: "zn" },
  });
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
  expect(metadata).toHaveBeenCalledExactlyOnceWith(
    "word_entries", "part_of_speech", { id: source.entryId, content_version: source.contentVersion, archived_at: null },
    rpcSignals[0],
  );
  expect(audio).not.toHaveBeenCalled();
});

it("does not substitute a scene from a differently bound dictionary or sense", async () => {
  scenes.mockResolvedValue({
    dictionarySlug: "other-dictionary",
    bindings: { [source.sourceEntryKey]: { src: `/card-scenes/${"a".repeat(64)}.webp`, provider: "owned", status: "accept" } },
  });
  metadata.mockResolvedValue({ data: { part_of_speech: null } });
  rpc.mockResolvedValue({ data: source });
  const response = await GET(request("&kind=details"), context);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({});
});

it("does not read card details without scope and discards them if scope changes", async () => {
  expect((await GET(request("&kind=details", false), context)).status).toBe(401);
  expect((await GET(request("&kind=details"), context)).status).toBe(404);
  expect(metadata).not.toHaveBeenCalled();
  expect(scenes).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ data: source }).mockResolvedValueOnce({ data: null });
  const revoked = await GET(request("&kind=details"), context);
  expect(revoked.status).toBe(404);
  expect(await revoked.json()).toEqual({ error: "not_found" });
});
