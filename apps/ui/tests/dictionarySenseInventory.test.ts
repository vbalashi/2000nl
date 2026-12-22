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

function fixture(purpose: "idioms" | "recall") {
  const folder = mkdtempSync(join(tmpdir(), "sense-test-"));
  folders.push(folder);
  const file = join(folder, "inventory.json");
  const fingerprint = purpose === "idioms" ? contentFingerprint(normalizeDictionaryContent(word))
    : createHash("sha256").update(JSON.stringify([word.headword, definition])).digest("hex");
  writeFileSync(file, JSON.stringify({
    schemaVersion: 2, purpose, language: "nl", identitySchemeVersion: "sample-v1",
    entries: { "meaning-1": fingerprint },
  }));
  vi.stubEnv(purpose === "idioms" ? "DICTIONARY_IDIOMS_FILE" : "DICTIONARY_RECALL_FILE", file);
  return file;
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
