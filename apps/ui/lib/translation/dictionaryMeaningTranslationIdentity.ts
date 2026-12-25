import { isStandaloneIdiom } from "./standaloneIdiom";
import type { DictionaryLookupPayload } from "../platform/lookupService";
import {
  contentFingerprint,
  normalizeDictionaryContent,
  verifyDictionaryContentAudioLinks,
} from "../platform/projections/dictionaryContent";
import { fullSourceDictionaryTranslationEnabled } from "./dictionaryTranslationExecutionPolicy";
import { buildDictionaryMeaningTranslationInventory, buildDictionaryMeaningTranslationRequest } from "./dictionaryMeaningTranslationContract";
import { dictionaryMeaningTranslationFingerprint } from "./dictionaryMeaningTranslationService";
import { getDictionaryMeaningPromptFingerprint } from "./prompts/promptFingerprint";
import {
  translationPipelineVersion,
  translationPolicyVersion,
} from "./translationPolicy";
import type { TranslationProviderName } from "./types";

export async function dictionaryMeaningTranslationIdentity(input: {
  wordEntryId: string;
  word: DictionaryLookupPayload;
  dbLang: string;
  provider: TranslationProviderName;
  localSourceOnly?: boolean;
  expectedSourceContentRevision?: string | null;
}) {
  const normalized = normalizeDictionaryContent(input.word);
  const normalizedRevision = input.localSourceOnly ? contentFingerprint(normalized) : null;
  // A producer can retain a link confirmed remotely or omit a link missing at
  // its serving origin. Verify either canonical shape locally against its row.
  const sourceContentRevision = normalizedRevision &&
    (input.expectedSourceContentRevision === undefined ||
      input.expectedSourceContentRevision === normalizedRevision)
    ? normalizedRevision
    : contentFingerprint(await verifyDictionaryContentAudioLinks(normalized, {
      localOnly: input.localSourceOnly,
    }));
  const request = (fullSourceDictionaryTranslationEnabled()?buildDictionaryMeaningTranslationInventory:buildDictionaryMeaningTranslationRequest)({
    entryId: input.wordEntryId,
    standaloneIdiom: isStandaloneIdiom(input.wordEntryId, sourceContentRevision, input.word),
    sourceContentFingerprint: sourceContentRevision,
    sourceLanguageCode:
      typeof input.word.language_code === "string"
        ? input.word.language_code
        : "nl",
    targetLanguageCode: input.dbLang,
    word: input.word,
  });
  const providerRevision = getDictionaryMeaningPromptFingerprint(input.provider, request.sourceLanguageCode);
  return {
    request,
    sourceContentRevision,
    providerRevision,
    policyVersion: translationPolicyVersion(input.provider, request),
    fingerprint: dictionaryMeaningTranslationFingerprint({
      request,
      pipelineVersion: translationPipelineVersion(request),
      provider: input.provider,
      promptFingerprint: providerRevision,
    }),
  };
}
