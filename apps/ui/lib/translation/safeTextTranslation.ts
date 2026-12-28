import { activeReaderMeaning, plainReaderContract } from "./readerMeaning";
import { captionFormatFor } from "./captionAlignment";
import { providerOutputTokenLimit } from "../providers/providerTransport";
import { assertProviderInput, assertTranslationPurpose, providerWorkIdentity, readProviderArtifact, runProviderWork } from "../providers/providerSafety";
import { createTranslator, loadTranslationConfigFromEnv } from "./translationProvider";
import { getTranslationPromptFingerprint } from "./prompts/promptFingerprint";
import { normalizeTranslationProviderError, safeTranslationProviderError } from "./translationProviderFailure";
import type { TranslationProviderTextRequest } from "./ITranslator";

export const TEXT_TRANSLATION_POLICY_VERSION = "platform-text-translation-v3";
async function prepareTranslation(accountId: string, kind: "text" | "draft", request: TranslationProviderTextRequest) {
  assertTranslationPurpose(request.purpose ?? "youtube-phrase-practice");
  const characters = assertProviderInput("translation", [...request.texts, ...(request.contextText ? [request.contextText] : [])]);
  const outputTokenLimit = providerOutputTokenLimit();
  const reader = kind === "text" && request.purpose === "pontix-phrase";
  const config = loadTranslationConfigFromEnv();
  const { provider, translator } = createTranslator(config);
  const meaning = reader && provider === "openai" ? await activeReaderMeaning() : undefined;
  const identity = providerWorkIdentity([
    TEXT_TRANSLATION_POLICY_VERSION, accountId, kind, request, provider,
    config.models, config.apiUrls, config.fallback, outputTokenLimit, meaning ? plainReaderContract : getTranslationPromptFingerprint(provider),
    ...(reader ? ["reader-plain-30d-v1"] : []),
    ...(meaning ? [meaning] : []),
    ...(request.purpose === "youtube-span-translation" && provider === "openai" ? ["exact-selection-v1"] : []),
    ...(request.alignment && provider === "openai" ? [captionFormatFor(request.contextText)] : []),
  ]);
  return { identity, characters, translator, provider, reader, meaning };
}

// Identical identity to generation. No admission, provider calls or mutations on a miss.
export async function readTextTranslation(accountId: string, request: TranslationProviderTextRequest) {
  const { identity } = await prepareTranslation(accountId, "text", request);
  const artifact = await readProviderArtifact("text", identity);
  const translations = artifact?.translations;
  if (!Array.isArray(translations) || translations.length !== 1) return null;
  if (typeof translations[0] !== "string" || !translations[0].trim()) return null;
  const note = typeof artifact?.note === "string" ? artifact.note.trim() : "";
  return { translatedText: translations[0].trim(), ...(note && { translatorComment: note }),
    ...(request.alignment && Array.isArray(artifact?.alignment) && { alignment: artifact.alignment }) };
}

export async function safeTextTranslation(accountId: string, kind: "text" | "draft", request: TranslationProviderTextRequest) {
  const { identity, characters, translator, provider, reader, meaning } = await prepareTranslation(accountId, kind, request);
  return runProviderWork({
    kind, identity, accountId, inputCharacters: characters,
    retention: reader ? "reader-30d" : undefined,
    failureCode: error => normalizeTranslationProviderError(error).failure.code,
    execute: async () => {
      const result = await translator.translateText(meaning ? { ...request, readerInstruction: meaning } : request);
      if (!Array.isArray(result?.translations) || result.translations.length !== request.texts.length || result.translations.some(text => typeof text !== "string" || !text.trim())
        || Buffer.byteLength(JSON.stringify(result), "utf8") > 524_288) throw safeTranslationProviderError("provider_response_error", null);
      return {
        ...(reader ? { cacheClass: "pontix-reader-v1" } : {}),
        translations: result.translations,
        ...(request.alignment && result.alignment?.length && { alignment: result.alignment }),
        literalTranslations: result.literalTranslations ?? [],
        note: result.note ?? null,
        providerUsed: result.meta?.providerUsed ?? provider,
        usedFallback: result.meta?.usedFallback === true,
      };
    },
  });
}
