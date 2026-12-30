import { matchInterfaceLanguage } from '@/lib/i18n/registry';
import { translationCode } from '@/lib/languages/translationChoices';

/** Browsers expose system language preferences as BCP 47 locale tags. */
export function systemInterfaceLanguage(locale: string | null | undefined): string {
  return matchInterfaceLanguage(locale) ?? 'en';
}
export function systemTranslationLanguage(locale: string | null | undefined): string {
  return translationCode(locale) ?? 'en';
}

/** A guest may confirm a device suggestion or choose a language from the list. */
export function systemSuggestedTranslationLanguage(
  locales: readonly string[],
  learningLanguage: string,
  availableLanguages?: readonly string[],
): string | null {
  const source = translationCode(learningLanguage);
  for (const locale of locales) {
    const candidate = translationCode(locale);
    if (!candidate) continue;
    // A native speaker of the learning language should choose explicitly.
    if (candidate === source) return null;
    if (!availableLanguages || availableLanguages.includes(candidate)) return candidate;
  }
  return null;
}
