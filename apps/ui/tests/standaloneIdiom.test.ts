import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { isStandaloneIdiom } from "@/lib/translation/standaloneIdiom";
import { buildDictionaryMeaningTranslationInventory, parseDictionaryMeaningTranslationResult } from "@/lib/translation/dictionaryMeaningTranslationContract";
import { buildDictionaryMeaningTranslationArtifact } from "@/lib/translation/dictionaryMeaningTranslationArtifact";
import { dictionaryMeaningTranslationCoverage } from "@/lib/translation/dictionaryMeaningTranslationReadiness";
import { translationPipelineVersion } from "@/lib/translation/translationPolicy";

const input = { entryId: "test", sourceContentFingerprint: "a".repeat(64),
  sourceLanguageCode: "nl", targetLanguageCode: "en",
  word: { headword: "een uitdrukking", raw: { meanings: [{ definition: "een betekenis" }] } } };

test("only exact dictionary membership enables an idiom request", () => {
  const directory = mkdtempSync(join(tmpdir(), "idiom-test-"));
  try {
    const file = join(directory, "inventory.json");
    writeFileSync(file, JSON.stringify({ test: input.sourceContentFingerprint }));
    vi.stubEnv("DICTIONARY_IDIOMS_FILE", file);
    expect(isStandaloneIdiom("test", input.sourceContentFingerprint)).toBe(true);
    expect(isStandaloneIdiom("another", input.sourceContentFingerprint)).toBe(false);
    expect(isStandaloneIdiom("test", "b".repeat(64))).toBe(false);
    vi.stubEnv("DICTIONARY_IDIOMS_FILE", "");
    expect(isStandaloneIdiom("test", input.sourceContentFingerprint)).toBe(false);
  } finally {
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true });
  }
});

test.each(["a literal image", null])("preserves the meaning independently of the optional literal %s", literalText => {
  const ordinary = buildDictionaryMeaningTranslationInventory(input);
  const request = buildDictionaryMeaningTranslationInventory({ ...input, standaloneIdiom: true });
  expect(translationPipelineVersion(request)).not.toBe(translationPipelineVersion(ordinary));
  expect(ordinary.content.some(item => item.role === "idiom")).toBe(false);
  expect(request.content).toContainEqual({ fieldId: "headword:idiom", role: "idiom", text: input.word.headword });
  const parsed = parseDictionaryMeaningTranslationResult(JSON.stringify({
    entryTranslation: { primaryText: "meaning", alternativeTexts: [], baseText: null, note: null },
    contentTranslations: request.content.map(({fieldId, role}) => ({ fieldId, text: "translated " + fieldId,
      ...(role === "idiom" ? { literalText } : {}) })),
  }), request);
  const overlay = buildDictionaryMeaningTranslationArtifact(parsed);
  expect(overlay.headword).toBe("meaning");
  expect(overlay.headwordIdiom?.literalText).toBe(literalText ?? undefined);
  expect(dictionaryMeaningTranslationCoverage(request, overlay).requestComplete).toBe(true);
  delete overlay.headwordIdiom;
  expect(dictionaryMeaningTranslationCoverage(request, overlay).missingFieldIds).toEqual(["headword:idiom"]);
});
