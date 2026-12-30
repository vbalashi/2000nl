import { interfaceLanguages } from "@/lib/i18n/registry";
import catalog from "./languageCatalog.json";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { languageDisplayName } from "./languageDisplayName";
export type CatalogLanguage = {
  code: string;
  name: string;
  codes: string[];
  native: string;
  search: string;
};
const nativeAliases: Record<string, string> = {
  krc: "къарачай тил малкъар тил карачаевский балкарский",
  zh: "中文 汉语 漢語 普通话",
  cmn: "中文 汉语 普通话",
  ar: "العربية",
  arb: "العربية",
  fa: "فارسی پارسی",
  pes: "فارسی",
};
export const normalizeLanguageSearch = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();
function nativeName(code: string) {
  try {
    return (
      new Intl.DisplayNames([code], { type: "language", fallback: "none" }).of(
        code,
      ) ?? ""
    );
  } catch {
    return "";
  }
}
// The learning-language picker is loaded separately. Its first render only
// needs native labels for the visible rows. Index one locale on demand.
export const catalogLanguages: CatalogLanguage[] = catalog.map(item => {
  let native: string | undefined;
  return {
    ...item,
    get native() { return native ??= nativeName(item.code); },
    search: normalizeLanguageSearch(
      [item.name, ...item.codes, nativeAliases[item.code] ?? ""].join(" "),
    ),
  };
});
const runtimeNames = new Map<string, string[]>();
function localizedNames(locale: string) {
  let names = runtimeNames.get(locale);
  if (!names) {
    names = catalogLanguages.map(item => normalizeLanguageSearch(languageDisplayName(locale, item.code, "")));
    runtimeNames.set(locale, names);
  }
  return names;
}
export function searchCatalogLanguages(query: string, locale?: OnboardingLanguage) {
  const term = normalizeLanguageSearch(query.trim());
  if (!term) return catalogLanguages;
  const labels = (locale ? [locale] : interfaceLanguages.map(item => item.code)).map(localizedNames);
  return catalogLanguages
    .filter((item, index) => item.search.includes(term) || labels.some(names => names[index].includes(term)) ||
      normalizeLanguageSearch(item.native).includes(term))
    .sort((a, b) => Number(b.codes.includes(term)) - Number(a.codes.includes(term)));
}
export function catalogLanguageLabel(
  locale: OnboardingLanguage,
  item: CatalogLanguage,
) {
  return languageDisplayName(locale, item.code, item.name);
}
const byName = new Map(catalogLanguages.map((item) => [item.name, item.code]));
byName.set("Русский", "ru");
export const catalogCodeFromName = (name: string) => byName.get(name);
