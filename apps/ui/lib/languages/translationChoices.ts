import { interfaceLanguages } from "@/lib/i18n/registry";
import type { CatalogLanguage } from "./languageCatalog";
import { languageDisplayName } from "./languageDisplayName";

// All current interface languages plus the translation choices used in setup.
// Never import the full learning catalog into the guest entry bundle.
const additionalCodes = [
  "bg", "bn", "ca", "cs", "da", "el", "et", "fi", "he", "hi", "hu", "id", "ja", "ko",
  "lt", "lv", "ms", "nb", "ro", "sk", "sl", "sr", "sv", "th", "ur", "vi", "zh",
];

// ISO aliases for the shortlist. Tested against the canonical catalog.
const aliases: Record<string, string[]> = {
  ar: ["ara"], bg: ["bul"], bn: ["ben"], ca: ["cat"],
  cs: ["ces", "cze"], da: ["dan"], de: ["deu", "ger"], el: ["ell", "gre"],
  en: ["eng"], es: ["spa"], et: ["est"], fa: ["fas", "per"],
  fi: ["fin"], fr: ["fra", "fre"], he: ["heb"], hi: ["hin"],
  hu: ["hun"], id: ["ind"], it: ["ita"], ja: ["jpn"],
  ko: ["kor"], lt: ["lit"], lv: ["lav"], ms: ["msa", "may"],
  nb: ["nob"], nl: ["nld", "dut"], pl: ["pol"], pt: ["por"],
  ro: ["ron", "rum"], ru: ["rus"], sk: ["slk", "slo"], sl: ["slv"],
  sr: ["srp"], sv: ["swe"], th: ["tha"], ti: ["tir"],
  tr: ["tur"], uk: ["ukr"], ur: ["urd"], vi: ["vie"],
  zh: ["zho", "chi"],
};
const nativeAliases: Record<string, string> = { zh: "中文 汉语 漢語 普通话", fa: "فارسی پارسی" };

export function translationCodes() {
  return [...new Set([...interfaceLanguages.map(item => item.code), ...additionalCodes])];
}

export function translationCode(locale?: string | null) {
  const base = locale?.toLowerCase().split(/[-_]/)[0];
  if (!base) return;
  return translationCodes().find(code => code === base || aliases[code]?.includes(base));
}

export const normalizeLanguageSearch = (text: string) =>
  text.trim().normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

function nativeName(code: string) {
  try {
    return new Intl.DisplayNames([code], { type: "language", fallback: "none" }).of(code) ?? "";
  } catch { return ""; }
}

export function translationChoices(locale: string, saved?: string | null): CatalogLanguage[] {
  const codes = new Set(translationCodes());
  if (saved && saved !== "off") codes.add(translationCode(saved) ?? saved);
  const collator = new Intl.Collator(locale);
  return [...codes].map(code => {
    const name = languageDisplayName(locale, code);
    const native = nativeName(code);
    const codes = [code, ...(aliases[code] ?? [])];
    const search = normalizeLanguageSearch([
      ...codes, name, native, nativeAliases[code] ?? "",
      ...interfaceLanguages.map(item => languageDisplayName(item.code, code, "")),
    ].join(" "));
    return { code, codes, name, native, search };
  }).sort((a,b) => collator.compare(a.name, b.name));
}

export function searchTranslations(items: CatalogLanguage[], query: string) {
  const term = normalizeLanguageSearch(query);
  if (!term) return items;
  return items.filter(item => item.search.includes(term)).sort((a, b) =>
    Number(b.codes.includes(term)) - Number(a.codes.includes(term)));
}
