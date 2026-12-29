import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { readDictionaryShortLabels, shortLabelDigest } from "@/lib/platform/dictionaryShortLabels";
import { contentFingerprint, normalizeDictionaryContent } from "@/lib/platform/projections/dictionaryContent";
import { resolveLookupTranslationContext } from "@/lib/platform/translationService";
import { dictionaryMeaningTranslationIdentity } from "@/lib/translation/dictionaryMeaningTranslationIdentity";

const entry = {
  id: "demo", headword: "blad", dictionary_slug: "sample", dictionary_kind: "curated",
  language_code: "nl", raw: {
    _source: { identity_scheme_version: "sample-v1", source_entry_key: "leaf" },
    meanings: [{ definition: "Groen deel van een boom." }],
  },
};
const overlay = { headword: "лист", meanings: [{ definition: "Зелёная часть дерева." }] };
const revision = contentFingerprint(normalizeDictionaryContent(entry));
const digest = shortLabelDigest(revision, overlay.headword, overlay.meanings[0].definition);
const dirs: string[] = [];
function fixture(label: string | null) {
  const dir = mkdtempSync(join(tmpdir(), "labels-"));
  dirs.push(dir);
  const file = join(dir, "labels.json");
  vi.stubEnv("DICTIONARY_SHORT_LABELS_FILE", file);
  writeFileSync(file, JSON.stringify({
    schema: "dictionary-short-labels-v1", source: "nl", target: "ru", dictionarySlug: "sample",
    scheme: "sample-v1", entries: { leaf: { digest, label } },
  }));
  return file;
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});

test("only a ready, current translation gets a label without changing identity", async () => {
  fixture("Лист растения");
  vi.stubEnv("TRANSLATION_PROVIDER", "openai");
  const identity = await dictionaryMeaningTranslationIdentity({
    word: entry, wordEntryId: entry.id, dbLang: "ru", provider: "openai",
  });
  const row = { word_entry_id: entry.id, source_content_revision: revision,
    translation_policy_version: identity.policyVersion, status: "ready", overlay };
  const query = { select: () => query, in: () => query, eq: () => query,
    maybeSingle: async () => ({ data: { translation_lang: "ru" } }),
    then: (resolve: (v: unknown) => void) => resolve({ data: [row] }) };
  const client = { user: { id: "demo" }, supabase: { from: () => query } } as never;
  async function lookup() {
    const result = await resolveLookupTranslationContext(client, client, [entry]);
    if (!result.ok) throw new Error("lookup failed");
    return normalizeDictionaryContent(entry, result.artifactsByEntryId.get(entry.id));
  }
  const content = await lookup();
  expect(content.summary).toMatchObject({ shortLabel: "Лист растения", definitionTranslation: overlay.meanings[0].definition });
  expect(content.headwordTranslation).toBe("лист");
  expect(contentFingerprint(content)).toBe(revision);
  row.overlay = { headword: "лист", meanings: [{ definition: "Другой текст" }] };
  expect((await lookup()).summary).not.toHaveProperty("shortLabel");
  row.overlay = overlay;
  row.status = "pending";
  expect((await lookup()).summary).not.toHaveProperty("shortLabel");
});

test("portable labels exclude private copies, other dictionaries and stale or invalid data", async () => {
  const file = fixture("Лист растения");
  const resolve = (await readDictionaryShortLabels("ru"))!;
  expect(resolve({ ...entry, id: "elsewhere" }, revision, overlay)).toBe("Лист растения");
  for (const patch of [{ management_kind: "user" }, { dictionary_kind: "user" },
    { dictionary_slug: "other" }, { language_code: "de" }, { raw: { ...entry.raw, meanings: [{}, {}] } }]) {
    expect(resolve({ ...entry, ...patch }, revision, overlay)).toBeUndefined();
  }
  expect(resolve(entry, "changed", overlay)).toBeUndefined();
  expect(resolve(entry, revision, { ...overlay, headword: "листок" })).toBeUndefined();
  expect(await readDictionaryShortLabels("en")).toBeUndefined();
  writeFileSync(file, "{");
  expect(await readDictionaryShortLabels("ru")).toBeUndefined();
  for (const label of [null, "", "a b c d", "x".repeat(25), "a\nb"]) {
    fixture(label);
    expect((await readDictionaryShortLabels("ru"))?.(entry, revision, overlay)).toBeUndefined();
  }
});

test("each language has an independent inventory, even for the same source key", async () => {
  const ru = fixture("Лист растения");
  const en = join(dirs[dirs.length - 1], "en.json");
  const english = { headword: "leaf", meanings: [{ definition: "A green part of a tree." }] };
  const binding = {
    digest: shortLabelDigest(revision, english.headword, english.meanings[0].definition),
    label: "Tree leaf",
  };
  vi.stubEnv("DICTIONARY_SHORT_LABELS_EN_FILE", en);
  expect(await readDictionaryShortLabels("en")).toBeUndefined();
  writeFileSync(en, JSON.stringify({
    schema: "dictionary-short-labels-v1", source: "nl", target: "en", dictionarySlug: "sample",
    scheme: "sample-v1", entries: { leaf: binding },
  }));
  const [first, second, russian] = await Promise.all([
    readDictionaryShortLabels("en"), readDictionaryShortLabels("en"), readDictionaryShortLabels("ru"),
  ]);
  expect(first?.(entry, revision, english)).toBe("Tree leaf");
  expect(second?.(entry, revision, english)).toBe("Tree leaf");
  expect(first?.(entry, revision, overlay)).toBeUndefined();
  expect(russian?.(entry, revision, overlay)).toBe("Лист растения");
  expect(await readDictionaryShortLabels("de")).toBeUndefined();
  writeFileSync(en, "{}");
  expect(await readDictionaryShortLabels("en")).toBeUndefined();
  vi.stubEnv("DICTIONARY_SHORT_LABELS_EN_FILE", ru);
  expect(await readDictionaryShortLabels("en")).toBeUndefined();
  expect((await readDictionaryShortLabels("ru"))?.(entry, revision, overlay)).toBe("Лист растения");
});

test("a new target needs only a matching inventory in the configured directory", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dictionary-labels-"));
  dirs.push(dir);
  vi.stubEnv("DICTIONARY_SHORT_LABELS_DIR", dir);
  const german = { headword: "Blatt", meanings: [{ definition: "Ein Teil einer Pflanze." }] };
  const binding = {
    digest: shortLabelDigest(revision, german.headword, german.meanings[0].definition),
    label: "Pflanzenblatt",
  };
  const file = JSON.stringify({
    schema: "dictionary-short-labels-v1", source: "nl", target: "de", dictionarySlug: "sample",
    scheme: "sample-v1", entries: { leaf: binding },
  });
  expect(await readDictionaryShortLabels("de")).toBeUndefined();
  writeFileSync(join(dir, "short-labels-de.json"), file);
  writeFileSync(join(dir, "short-labels-fr.json"), file);
  expect((await readDictionaryShortLabels("de"))?.(entry, revision, german)).toBe("Pflanzenblatt");
  for (const language of ["fr", "off", "../de", "de/../../de", "unknown", "de\n"]) {
    expect(await readDictionaryShortLabels(language)).toBeUndefined();
  }
});
