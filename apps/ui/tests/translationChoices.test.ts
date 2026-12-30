import { expect, test } from "vitest";
import { interfaceLanguages } from "@/lib/i18n/registry";
import catalog from "@/lib/languages/languageCatalog.json";
import { translationChoices, translationCode, translationCodes, searchTranslations } from "@/lib/languages/translationChoices";
import { systemSuggestedTranslationLanguage } from "@/lib/onboarding/systemLanguageDefaults";

test("the setup shortlist supports every interface language and its ISO aliases", () => {
  const choices = translationChoices("en");
  expect(choices).toHaveLength(41);
  expect(new Set(choices.map(item => item.code))).toEqual(new Set(translationCodes()));
  for (const {code} of interfaceLanguages) expect(translationCodes()).toContain(code);
  for (const item of choices) {
    expect(item.codes).toEqual(catalog.find(lang => lang.code === item.code)?.codes);
    for (const alias of item.codes) expect(translationCode(alias)).toBe(item.code);
  }
});

test("translation lookup keeps native names, accents and exact code priority", () => {
  const list = translationChoices("de");
  for (const query of ["pol", "польский", "polski", "polish", "Polnisch"]) {
    expect(searchTranslations(list, query).some(item => item.code === "pl")).toBe(true);
  }
  expect(searchTranslations(list, "es")[0].code).toBe("es");
  expect(searchTranslations(list, "espanol")[0].code).toBe("es");
  expect(searchTranslations(list, "中文")[0].code).toBe("zh");
});

test("legacy choices stay visible only for the existing selection", () => {
  expect(translationChoices("en").some(item => item.code === "krc")).toBe(false);
  expect(translationChoices("en", "krc").some(item => item.code === "krc")).toBe(true);
  expect(translationChoices("en", "off")).toHaveLength(41);
  expect(systemSuggestedTranslationLanguage(["krc", "pl"], "nld")).toBe("pl");
  expect(systemSuggestedTranslationLanguage(["nld", "pl"], "nl")).toBeNull();
});
