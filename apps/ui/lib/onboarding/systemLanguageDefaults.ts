import { matchInterfaceLanguage } from '@/lib/i18n/registry';
import catalogLanguages from '@/lib/languages/languageCatalog.json';

/** Browsers expose system language preferences as BCP 47 locale tags. */
export function systemInterfaceLanguage(locale: string | null | undefined): string {
  return matchInterfaceLanguage(locale) ?? 'en';
}
export function systemTranslationLanguage(locale: string | null | undefined): string {
  const code = locale?.toLowerCase().replaceAll('_','-').split('-')[0] ?? '';
  return catalogLanguages.some(item => item.code === code || item.codes.includes(code)) ? code : 'en';
}

function catalogCode(locale: string): string | undefined {
  const code = locale.toLowerCase().replaceAll('_', '-').split('-')[0];
  return catalogLanguages.find(item => item.code === code || item.codes.includes(code))?.code;
}

/** A guest may confirm a device suggestion or choose a language from the list. */
export function systemSuggestedTranslationLanguage(
  locales: readonly string[],
  learningLanguage: string,
  availableLanguages?: readonly string[],
): string | null {
  const source = catalogCode(learningLanguage);
  for (const locale of locales) {
    const candidate = catalogCode(locale);
    if (!candidate) continue;
    // A native speaker of the learning language should choose explicitly.
    if (candidate === source) return null;
    if (!availableLanguages || availableLanguages.includes(candidate)) return candidate;
  }
  return null;
}
