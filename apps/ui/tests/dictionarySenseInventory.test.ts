import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { readSenseInventory } from "@/lib/platform/dictionarySenseInventory";
import { definitionRecallText } from "@/lib/platform/definitionRecall";
import { resolvePlatformV2Translations } from "@/lib/platform/platformV2TranslationService";
import { contentFingerprint, normalizeDictionaryContent } from "@/lib/platform/projections/dictionaryContent";
import { dictionaryMeaningTranslationIdentity } from "@/lib/translation/dictionaryMeaningTranslationIdentity";

const source = { identity_scheme_version: "sample-v1", source_entry_key: "meaning-1" };
const word = { id: "local", language_code: "nl", headword: "een test", raw: {
  _source: source, meanings: [{ definition: "Dit is een test." }],
} };
const definition = word.raw.meanings[0].definition;
const folders: string[] = [];

function install(purpose: "idioms" | "recall", data: unknown) {
  const folder = mkdtempSync(join(tmpdir(), "sense-test-"));
  folders.push(folder);
  const file = join(folder, "inventory.json");
  writeFileSync(file, JSON.stringify(data));
  vi.stubEnv(purpose === "idioms" ? "DICTIONARY_IDIOMS_FILE" : "DICTIONARY_RECALL_FILE", file);
  return file;
}

function fixture(purpose: "idioms" | "recall") {
  const fingerprint = purpose === "idioms" ? contentFingerprint(normalizeDictionaryContent(word))
    : createHash("sha256").update(JSON.stringify([word.headword, definition])).digest("hex");
  return install(purpose, {
    schemaVersion: 2, purpose, language: "nl", identitySchemeVersion: "sample-v1",
    entries: { "meaning-1": fingerprint },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of folders.splice(0)) rmSync(dir, {recursive: true});
});

test("reviewed omissions travel across installations but never across meanings, personal copies or changed text", () => {
  const file = fixture("recall");
  const moved = { ...word, id: "remote" };
  expect(definitionRecallText(moved.id, moved.headword, definition, moved)).toBe("Dit is …");
  expect(definitionRecallText(moved.id, moved.headword, definition + " Extra.", moved)).toBeUndefined();
  for (const entry of [
    {...word, language_code:"en"}, {...word, management_kind:"user"}, {...word, dictionary_kind:"user"},
    {...word, raw:{}}, {...word, raw:{_source:{...source, identity_scheme_version:"old"}}},
    {...word, raw:{_source:{...source, source_entry_key:"meaning-2"}}},
  ]) expect(definitionRecallText(entry.id, entry.headword, definition, entry)).toBeUndefined();
  expect(definitionRecallText("meaning-1", word.headword, definition)).toBeUndefined();
  expect(() => readSenseInventory(file, "idioms")).toThrow("invalid_sense_inventory");
});

test("a standalone unit display spelling keeps its original translation request and fingerprint", async () => {
  fixture("idioms");
  const identity = (unit_headword?: string) => dictionaryMeaningTranslationIdentity({
    wordEntryId: word.id, dbLang: "en", provider: "openai", localSourceOnly: true,
    word: { ...word, management_kind: "source", raw: { ...word.raw, lexical_v1: { reference_only: false, unit_headword } } },
  });
  const original = await identity();
  expect(original.request.content).toContainEqual({ fieldId: "headword:idiom", role: "idiom", text: word.headword });
  expect(await identity("een test doorstaan")).toEqual(original);
});

test("translation worker and UI agree on a portable idiom and expose no source metadata", async () => {
  fixture("idioms");
  vi.stubEnv("TRANSLATION_PROVIDER", "openai");
  for (const id of ["local", "remote"]) {
    const entry = {...word,id};
    const identity = await dictionaryMeaningTranslationIdentity({
      wordEntryId:id, word:entry, dbLang:"en", provider:"openai",
    });
    expect(identity.request.content.some(item => item.fieldId === "headword:idiom")).toBe(true);
    const row = {
      id:"translation", word_entry_id:id, status:"ready", source_content_revision:identity.sourceContentRevision,
      translation_policy_version:identity.policyVersion,
      overlay:{headword:"meaning", headwordIdiom:{text:"meaning",literalText:"literal"}},
    };
    const query = {select:()=>query, in:()=>query, eq:()=>query,
      then:(resolve:(value:unknown)=>void) => resolve({data:[row],error:null})};
    const result = await resolvePlatformV2Translations(
      {supabase:{from:()=>query}} as never, {entries:[entry],bindingsByEntryId:new Map(),targetLanguageCode:"en"},
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    const projection = result.byEntryId.get(id);
    expect(projection?.entryTranslation?.literalText).toBe("literal");
    expect(JSON.stringify(projection)).not.toContain("meaning-1");
  }
  const changed = {...word,raw:{...word.raw,meanings:[{definition:"Andere tekst."}]}};
  const identity = await dictionaryMeaningTranslationIdentity({
    wordEntryId:changed.id, word:changed, dbLang:"en", provider:"openai",
  });
  expect(identity.request.content.some(item => item.fieldId === "headword:idiom")).toBe(false);
});

const part = {
  language: "nl",
  identitySchemeVersion: "sample-v1",
  entries: { "meaning-1": "a".repeat(64) },
};
const bundle = { schemaVersion: 3, purpose: "idioms", inventories: [part] };

test("v3 scopes a shared key by language and scheme, with no row-ID fallback", () => {
  const file = install("idioms", {
    ...bundle,
    inventories: [
      part,
      { ...part, language: "en", entries: { "meaning-1": "b".repeat(64) } },
      { ...part, identitySchemeVersion: "sample-v2", entries: { "meaning-1": "c".repeat(64) } },
    ],
  });
  const find = readSenseInventory(file, "idioms");
  expect(find("moved", word)).toBe("a".repeat(64));
  expect(find("moved", { ...word, language_code: "en" })).toBe("b".repeat(64));
  const otherScheme = { _source: { ...source, identity_scheme_version: "sample-v2" } };
  expect(find("moved", { ...word, raw: otherScheme })).toBe("c".repeat(64));
  expect(find("meaning-1")).toBeUndefined();
  for (const entry of [
    { ...word, language_code: "fr" },
    { ...word, language_code: "en", raw: otherScheme },
    { ...word, raw: { _source: { ...source, source_entry_key: "unknown" } } },
    { ...word, raw: { _source: { source_entry_key: "meaning-1" } } },
    { ...word, management_kind: "user" },
    { ...word, dictionary_kind: "user" },
    { ...word, raw: {} },
  ]) expect(find("meaning-1", entry)).toBeUndefined();
  expect(() => readSenseInventory(file, "recall")).toThrow("invalid_sense_inventory");
});

test("v3 rejects invalid or ambiguous bundles in full", () => {
  for (const data of [
    { ...bundle, schemaVersion: 4 },
    { ...bundle, entries: part.entries },
    { ...bundle, inventories: {} },
    { ...bundle, inventories: [] },
    { ...bundle, inventories: [part, null] },
    { ...bundle, inventories: [part, { ...part, entries: {} }] },
    { ...bundle, inventories: [{ ...part, purpose: "recall" }] },
    { ...bundle, inventories: [{ ...part, language: " " }] },
    { ...bundle, inventories: [{ ...part, identitySchemeVersion: "" }] },
    { ...bundle, inventories: [{ ...part, entries: [] }] },
  ]) {
    const file = install("idioms", data);
    expect(() => readSenseInventory(file, "idioms")).toThrow("invalid_sense_inventory");
  }
  for (const entries of [
    { "": "a".repeat(64) },
    { " ": "a".repeat(64) },
    { other: "A".repeat(64) },
    { other: null },
  ]) {
    const file = install("idioms", {
      ...bundle, inventories: [part, { ...part, language: "en", entries }],
    });
    expect(() => readSenseInventory(file, "idioms")).toThrow("invalid_sense_binding");
  }
});

test("v3 recall keeps review decisions separate from idiom bindings", () => {
  const expected = createHash("sha256").update(JSON.stringify([word.headword, definition])).digest("hex");
  const file = install("recall", {
    ...bundle,
    purpose: "recall",
    inventories: [{ ...part, entries: { "meaning-1": expected } }],
  });
  expect(definitionRecallText("other", word.headword, definition, word)).toBe("Dit is …");
  expect(definitionRecallText("other", word.headword, definition + " Extra.", word)).toBeUndefined();
  expect(() => readSenseInventory(file, "idioms")).toThrow("invalid_sense_inventory");
});

test.each(["true", "false"])("bulk, worker and app keep v2 identities under v3 (full source %s)", async full => {
  vi.stubEnv("TRANSLATION_PROVIDER", "openai");
  vi.stubEnv("DICTIONARY_TRANSLATION_FULL_SOURCE_ENABLED", full);
  const words = [word, {
    id: "another",
    language_code: "en",
    headword: "a test",
    raw: { _source: source, meanings: [{ definition: "This is a test." }] },
  }];
  const inventories = words.map(entry => ({
    ...part,
    language: entry.language_code,
    entries: { "meaning-1": contentFingerprint(normalizeDictionaryContent(entry)) },
  }));
  const dbLang = "fr";
  const before: Awaited<ReturnType<typeof dictionaryMeaningTranslationIdentity>>[] = [];
  for (const [i, entry] of words.entries()) {
    install("idioms", { schemaVersion: 2, purpose: "idioms", ...inventories[i] });
    before.push(await dictionaryMeaningTranslationIdentity({
      wordEntryId: entry.id, word: { ...entry, management_kind: "source" }, dbLang, provider: "openai",
    }));
  }
  install("idioms", { ...bundle, inventories });
  for (const [i, entry] of words.entries()) {
    // The worker RPC carries raw and language_code, without management_kind.
    const identity = await dictionaryMeaningTranslationIdentity({
      wordEntryId: entry.id, word: entry, dbLang, provider: "openai",
    });
    expect(identity).toEqual(before[i]);
    expect(identity.request.content.map(field => field.fieldId)).toContain("headword:idiom");
  }
  const translations = words.map((entry, i) => ({
    id: "translation-" + i, word_entry_id: entry.id, status: "ready",
    source_content_revision: before[i].sourceContentRevision,
    translation_policy_version: before[i].policyVersion,
    overlay: { headword: "meaning", headwordIdiom: { text: "meaning", literalText: "literal-" + i } },
  }));
  const query = { select: () => query, in: () => query, eq: () => query,
    then: (resolve: (value: unknown) => void) => resolve({ data: translations, error: null }) };
  const result = await resolvePlatformV2Translations(
    { supabase: { from: () => query } } as never,
    { entries: words.map(w => ({ ...w, dictionary_kind: "curated" })),
      bindingsByEntryId: new Map(), targetLanguageCode: dbLang },
  );
  if (!result.ok) throw new Error(result.error);
  for (const [i, entry] of words.entries()) {
    const projection = result.byEntryId.get(entry.id);
    expect(projection?.entryTranslation?.literalText).toBe("literal-" + i);
    expect(JSON.stringify(projection)).not.toContain("meaning-1");
  }
});
