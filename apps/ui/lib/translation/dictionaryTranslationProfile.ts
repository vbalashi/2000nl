export type DictionaryTranslationProfileName =
  | "luna6" | "luna6-v5" | "luna6-v6" | "luna6-v7" | "luna6-v8" | "luna6-v9" | "luna6-v10" | "luna6-v11" | "luna6-v8-high"
  | "gpt41" | "legacy";
const lunaPrompts = {
  luna6: "luna6_v11", "luna6-v11": "luna6_v11", "luna6-v5": "luna6_v5", "luna6-v6": "luna6_v6",
  "luna6-v7": "luna6_v7", "luna6-v8": "luna6_v8", "luna6-v9": "luna6_v9", "luna6-v10": "luna6_v10", "luna6-v8-high": "luna6_v8",
} as const;
/** A single profile selects model, prompt and cache identity; rollback is explicit. */
export function dictionaryTranslationProfile(sourceLanguageCode = "nl") {
  const selected = process.env.DICTIONARY_TRANSLATION_PROFILE?.trim() || "luna6";
  if (!(Object.hasOwn(lunaPrompts, selected) || selected === "gpt41" || selected === "legacy")) {
    throw new Error("invalid_dictionary_translation_profile");
  }
  const id = selected as DictionaryTranslationProfileName;
  const luna = id !== "gpt41" && id !== "legacy";
  const modelVariable = luna ? "AZURE_OPENAI_GPT6_LUNA_MODEL" : "AZURE_OPENAI_GPT41_MODEL";
  const backend = process.env.DICTIONARY_TRANSLATION_BACKEND?.trim() || "azure";
  if ((backend !== "azure" && backend !== "openai") || (backend === "openai" && id === "legacy")) {
    throw new Error("invalid_dictionary_translation_backend");
  }
  const model = backend === "openai"
    ? process.env.DICTIONARY_OPENAI_MODEL?.trim()
    : process.env[modelVariable]?.trim();
  const prompt = luna ? lunaPrompts[id as keyof typeof lunaPrompts] : "gpt41_v4";
  const multilingual = sourceLanguageCode.toLowerCase().split(/[-_]/, 1)[0] !== "nl";
  const promptStem = multilingual ? "openai_dictionary_meaning_multilingual_v1" : `openai_dictionary_meaning_${prompt}`;
  return {
    id,
    backend,
    model: model || undefined,
    envPrefix: luna ? "AZURE_OPENAI_GPT6_LUNA" : "AZURE_OPENAI_GPT41",
    timeoutMs: luna ? 180_000 : 15_000,
    literalIdioms: luna && id !== "luna6-v5",
    systemFile: id === "legacy" && !multilingual ? "openai_dictionary_meaning_system_v1.txt" : `${promptStem}_system.txt`,
    userFile: id === "legacy" && !multilingual ? "openai_dictionary_meaning_user_v1.txt" : `${promptStem}_user.txt`,
    requestSettings: luna
      ? { reasoning_effort: (id === "luna6" || id === "luna6-v11" || id === "luna6-v10" || id === "luna6-v8-high") ? "high" as const : "low" as const, max_completion_tokens: 32768, ...(id !== "luna6-v5" ? { response_format: { type: "json_object" as const } } : {}) }
      : { temperature: 0, max_tokens: 2200 },
  };
}
