import { expect, test } from 'vitest';
import { matchDeviceInterfaceLanguage } from '@/lib/onboardingI18n';
import { systemInterfaceLanguage, systemSuggestedTranslationLanguage, systemTranslationLanguage } from '@/lib/onboarding/systemLanguageDefaults';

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

test('device interface uses the first registered browser preference with English fallback', () => {
 expect(matchDeviceInterfaceLanguage(['zz-ZZ', 'ar-EG', 'ru-RU'])).toBe('ar');
 expect(matchDeviceInterfaceLanguage(['fa-IR', 'en-US'])).toBe('fa');
 expect(matchDeviceInterfaceLanguage(['sv-SE', 'de-DE'])).toBe('de');
 expect(matchDeviceInterfaceLanguage(['it-IT', 'de-DE'])).toBe('it');
 expect(matchDeviceInterfaceLanguage(['zz-ZZ', 'sv-SE'])).toBe('en');
 expect(matchDeviceInterfaceLanguage([])).toBe('en');
});

test('translation suggestion matches the independent device language and offered targets', () => {
 expect(systemSuggestedTranslationLanguage(['it-IT'], 'nl', ['it', 'en'])).toBe('it');
 expect(systemSuggestedTranslationLanguage(['zh-Hant-HK'], 'nl', ['zh'])).toBe('zh');
 expect(systemSuggestedTranslationLanguage(['ru-RU', 'uk-UA'], 'nl', ['uk'])).toBe('uk');
 expect(systemSuggestedTranslationLanguage(['ara-EG'], 'nl', ['ar'])).toBe('ar');
 expect(systemSuggestedTranslationLanguage(['zz-ZZ'], 'nl', ['en'])).toBeNull();
 expect(systemSuggestedTranslationLanguage(['ru-RU'], 'nl', ['en'])).toBeNull();
 expect(systemSuggestedTranslationLanguage([], 'nl')).toBeNull();
});

test('translation requires an explicit choice when the device matches the material', () => {
 expect(systemSuggestedTranslationLanguage(['nl-NL', 'en-US'], 'nl', ['en'])).toBeNull();
 expect(systemSuggestedTranslationLanguage(['nld-BE', 'en-US'], 'nl', ['en'])).toBeNull();
});
