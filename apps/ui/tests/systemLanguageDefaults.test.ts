import { expect, test } from 'vitest';
import { systemInterfaceLanguage, systemTranslationLanguage } from '@/lib/onboarding/systemLanguageDefaults';

test('interface language uses the supported system language or English', () => {
 expect(systemInterfaceLanguage('ru-RU')).toBe('ru');
 expect(systemInterfaceLanguage('zz-ZZ')).toBe('en');
 expect(systemInterfaceLanguage(null)).toBe('en');
});
test('translation language uses the language catalog independently of interface support', () => {
 expect(systemTranslationLanguage('ru-RU')).toBe('ru');
 expect(systemTranslationLanguage('it-IT')).toBe('it');
 expect(systemTranslationLanguage('zz-ZZ')).toBe('en');
 expect(systemTranslationLanguage(null)).toBe('en');
});
