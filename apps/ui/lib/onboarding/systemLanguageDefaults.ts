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
