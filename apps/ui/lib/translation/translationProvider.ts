import { dictionaryTranslationProfile } from "./dictionaryTranslationProfile";
import { DeepLTranslator } from "./deeplTranslator";
import { GeminiTranslator } from "./geminiTranslator";
import { ITranslator } from "./ITranslator";
import { OpenAITranslator } from "./openaiTranslator";
import type { TranslationConfig, TranslationProviderName } from "./types";

type TranslationProviderResult = {
  provider: TranslationProviderName;
  translator: ITranslator;
};

const supportedProviders: TranslationProviderName[] = ["deepl", "openai", "gemini"];

function normalizeProvider(value: string | undefined | null) {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "deepl" || normalized === "openai" || normalized === "gemini") {
    return normalized as TranslationProviderName;
  }
  return null;
}

function providerHasKey(provider: TranslationProviderName, apiKeys: TranslationConfig["apiKeys"]) {
  if (provider === "deepl") return Boolean(apiKeys.deepl);
  if (provider === "openai") return Boolean(apiKeys.openai);
  if (provider === "gemini") return Boolean(apiKeys.gemini);
  return false;
}

function instantiateProvider(
  provider: TranslationProviderName,
  config: TranslationConfig,
  singleAttempt: boolean
): TranslationProviderResult | null {
  if (!supportedProviders.includes(provider)) return null;
  if (!providerHasKey(provider, config.apiKeys)) return null;

  if (provider === "deepl") {
    return {
      provider,
      translator: new DeepLTranslator({
        apiKey: config.apiKeys.deepl ?? "",
        apiUrl: config.apiUrls?.deepl,
      }),
    };
  }

  if (provider === "openai") {
    const fallback =
      config.fallback === "deepl" && providerHasKey("deepl", config.apiKeys)
        ? new DeepLTranslator({
            apiKey: config.apiKeys.deepl ?? "",
            apiUrl: config.apiUrls?.deepl,
          })
        : undefined;

    return {
      provider,
      translator: new OpenAITranslator({
        apiKey: config.apiKeys.openai ?? "",
        apiUrl: config.apiUrls?.openai,
        model: config.models?.openai,
        fallback: singleAttempt ? undefined : fallback,
        maxRetries: singleAttempt ? 0 : undefined,
      }),
    };
  }

  if (provider === "gemini") {
    const fallback =
      config.fallback === "deepl" && providerHasKey("deepl", config.apiKeys)
        ? new DeepLTranslator({
            apiKey: config.apiKeys.deepl ?? "",
            apiUrl: config.apiUrls?.deepl,
          })
        : undefined;

    return {
      provider,
      translator: new GeminiTranslator({
        apiKey: config.apiKeys.gemini ?? "",
        apiUrl: config.apiUrls?.gemini,
        model: config.models?.gemini,
        fallback: singleAttempt ? undefined : fallback,
        maxRetries: singleAttempt ? 0 : undefined,
      }),
    };
  }

  return null;
}

export function createTranslator(config: TranslationConfig, options: { singleAttempt?: boolean } = {}): TranslationProviderResult {
  const providersToTry = [config.provider, config.fallback].filter(Boolean) as TranslationProviderName[];
  const uniqueProviders = Array.from(new Set(providersToTry));

  for (const provider of uniqueProviders) {
    const instance = instantiateProvider(provider, config, options.singleAttempt === true);
    if (instance) return instance;
  }

  const checked = uniqueProviders.length ? uniqueProviders.join(", ") : "(none)";
  throw new Error(`No supported translation providers available. Checked: ${checked}`);
}

function buildAzureOpenAiUrl(opts: {
  endpoint: string;
  deployment: string;
  apiVersion: string;
}) {
  const rawEndpoint = opts.endpoint.trim().replace(/\/+$/, "");
  if (!rawEndpoint) return "";

  const endpointAlreadyHasChatCompletions = /\/chat\/completions$/i.test(rawEndpoint);
  if (endpointAlreadyHasChatCompletions) return rawEndpoint;

  const endpointHasOpenAiV1 = /\/openai\/v1$/i.test(rawEndpoint);
  const endpointBase = rawEndpoint
    .replace(/\/openai\/v1$/i, "")
    .replace(/\/openai$/i, "");

  if (opts.apiVersion && opts.deployment) {
    return `${endpointBase}/openai/deployments/${encodeURIComponent(
      opts.deployment
    )}/chat/completions?api-version=${encodeURIComponent(opts.apiVersion)}`;
  }

  if (endpointHasOpenAiV1) {
    return `${rawEndpoint}/chat/completions`;
  }
  return `${endpointBase}/openai/v1/chat/completions`;
}

export function loadTranslationConfigFromEnv(options: { purpose?: "dictionary" } = {}): TranslationConfig {
  const provider = normalizeProvider(process.env.TRANSLATION_PROVIDER) ?? "openai";
  const fallback =
    normalizeProvider(process.env.TRANSLATION_FALLBACK) ??
    (provider === "openai" || provider === "gemini" ? "deepl" : undefined);

  // Azure OpenAI support:
  // - Prefer AZURE_OPENAI_* vars when set (common local/prod setup).
  // - If AZURE_OPENAI_API_VERSION is set, use the deployments-style endpoint.
  // - Otherwise use the OpenAI-compatible v1 endpoint at `/openai/v1/` and treat
  //   OPENAI_MODEL (or AZURE_OPENAI_DEPLOYMENT) as the deployment name.
  const azureEndpoint = process.env.AZURE_OPENAI_ENDPOINT?.trim() || "";
  const azureApiKey = process.env.AZURE_OPENAI_API_KEY?.trim() || "";
  const azureDeployment =
    process.env.AZURE_OPENAI_DEPLOYMENT?.trim() ||
    process.env.AZURE_OPENAI_MODEL?.trim() ||
    process.env.OPENAI_MODEL?.trim() ||
    "";
  const azureApiVersion = process.env.AZURE_OPENAI_API_VERSION?.trim() || "";

  const openaiApiUrlFromEnv = process.env.OPENAI_API_URL?.trim() || "";
  const openaiApiUrl =
    openaiApiUrlFromEnv ||
    (azureEndpoint
      ? buildAzureOpenAiUrl({
          endpoint: azureEndpoint,
          deployment: azureDeployment,
          apiVersion: azureApiVersion,
        })
      : "");

  // Prefer Azure key when configured (many setups still leave OPENAI_API_KEY set).
  const openaiApiKey = (azureApiKey || process.env.OPENAI_API_KEY?.trim() || "") || undefined;
  const openaiModel =
    azureDeployment || process.env.OPENAI_MODEL?.trim() || undefined;

  if (options.purpose === "dictionary" && provider === "openai") {
    const profile = dictionaryTranslationProfile();
    if (profile.backend === "openai") {
      // Only the translator's fixed direct endpoint may receive this credential.
      const key = process.env.DICTIONARY_OPENAI_API_KEY?.trim();
      if (!key || !profile.model) return { provider, apiKeys: {} };
      return { provider, apiKeys: { openai: key }, models: { openai: profile.model } };
    }
    if (profile.id !== "legacy") {
      const prefix = profile.envPrefix;
      const legacyAzureProfile = profile.id === "gpt41";
      const endpoint = process.env[`${prefix}_ENDPOINT`]?.trim() ||
        (legacyAzureProfile ? azureEndpoint : "");
      const key = process.env[`${prefix}_API_KEY_PRIMARY`]?.trim() ||
        process.env[`${prefix}_API_KEY`]?.trim() ||
        (legacyAzureProfile ? process.env.AZURE_OPENAI_API_KEY_PRIMARY?.trim() || azureApiKey : "");
      // Missing primary configuration must not silently turn the default into DeepL.
      if (!endpoint || !key || !profile.model) return { provider, apiKeys: {} };
      return { provider, fallback, apiKeys: { openai: key, deepl: process.env.DEEPL_API_KEY },
        apiUrls: { openai: buildAzureOpenAiUrl({endpoint, deployment: profile.model ?? "", apiVersion: ""}), deepl: process.env.DEEPL_API_URL },
        models: { openai: profile.model } };
    }
  }

  return {
    provider,
    fallback,
    apiKeys: {
      deepl: process.env.DEEPL_API_KEY,
      openai: openaiApiKey,
      gemini: process.env.GEMINI_API_KEY,
    },
    apiUrls: {
      deepl: process.env.DEEPL_API_URL,
      openai: openaiApiUrl || undefined,
      gemini: process.env.GEMINI_API_URL,
    },
    models: {
      openai: openaiModel,
      gemini: process.env.GEMINI_MODEL,
    },
  };
}
