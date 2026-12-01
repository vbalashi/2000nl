const starterVoices = {
  de: { locale: "de-DE", azureVoice: "de-DE-KatjaNeural" },
  en: { locale: "en-GB", azureVoice: "en-GB-SoniaNeural" },
  es: { locale: "es-ES", azureVoice: "es-ES-ElviraNeural" },
  fr: { locale: "fr-FR", azureVoice: "fr-FR-DeniseNeural" },
} as const;

export type EntryAudioLanguage = (typeof starterVoices)[keyof typeof starterVoices];

export function getEntryAudioLanguage(languageCode?: string | null): EntryAudioLanguage | undefined {
  const language = languageCode?.trim().toLowerCase().split("-")[0];
  if (language && Object.hasOwn(starterVoices, language)) {
    return starterVoices[language as keyof typeof starterVoices];
  }
}
