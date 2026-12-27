import { recordProviderConfigurationFault } from "../providers/providerDiagnostics";
import { providerFetch } from "../providers/providerTransport";
import {
  ITranslator,
  type TranslationProviderTextRequest,
  type TranslationProviderTextResult,
} from "./ITranslator";
import {
  normalizeTranslationProviderError,
  safeTranslationProviderError,
} from "./translationProviderFailure";

type DeepLTranslatorOptions = {
  apiKey: string;
  apiUrl?: string;
};

function normalizeLang(lang: string) {
  return lang.trim().replace("_", "-").toUpperCase();
}

function escapeXml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unescapeXml(text: string) {
  return text
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

function buildContextXml(texts: string[]) {
  const body = texts
    .map((text, index) => `<t id=\"${index}\">${escapeXml(text)}</t>`)
    .join("");
  return `<translations>${body}</translations>`;
}

function parseContextXml(xml: string, expectedCount: number) {
  const out: Array<string | undefined> = new Array(expectedCount).fill(undefined);
  const re = /<t\b[^>]*\bid="(\d+)"[^>]*>([\s\S]*?)<\/t>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml))) {
    const idx = Number(match[1]);
    if (!Number.isFinite(idx) || idx < 0 || idx >= expectedCount) continue;
    const raw = match[2] ?? "";
    out[idx] = unescapeXml(raw.trim());
  }

  const missing = out.findIndex((v) => typeof v !== "string");
  if (missing !== -1) {
    throw new Error(
      `DeepL returned incomplete XML translation (missing index ${missing})`
    );
  }

  return out as string[];
}

export class DeepLTranslator implements ITranslator {
  private apiKey: string;
  private apiUrl: string;

  constructor(options: DeepLTranslatorOptions) {
    this.apiKey = options.apiKey;
    this.apiUrl = options.apiUrl ?? "https://api-free.deepl.com/v2/translate";
  }

  async translateText(
    request: TranslationProviderTextRequest,
  ): Promise<TranslationProviderTextResult> {
    const translations = await this.translate(
      request.texts,
      request.targetLanguageCode,
      request.purpose === "pontix-phrase" ? request.contextText : undefined,
    );
    return {
      translations,
      meta: {
        providerSelected: "deepl",
        providerUsed: "deepl",
        usedFallback: false,
      },
    };
  }

  async translate(text: string, targetLang: string): Promise<string>;
  async translate(texts: string[], targetLang: string, context?: string | null): Promise<string[]>;
  async translate(textOrTexts: string | string[], targetLang: string, context?: string | null) {
    const texts = Array.isArray(textOrTexts) ? textOrTexts : [textOrTexts];
    if (!this.apiKey) {
      throw new Error("DEEPL_API_KEY is not configured");
    }

    const params = new URLSearchParams();
    if (context) params.set("context", context);
    params.set("target_lang", normalizeLang(targetLang));
    params.set("tag_handling", "xml");
    params.set("preserve_formatting", "1");
    const xml = buildContextXml(texts);
    params.append("text", xml);

    try {
      const res = await providerFetch(this.apiUrl, {
        method: "POST", redirect: "error",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: `DeepL-Auth-Key ${this.apiKey}`,
        },
        body: params.toString(),
      }, "deepl", [...xml].length);

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        recordProviderConfigurationFault("deepl", res.status, body);
        throw safeTranslationProviderError("provider_http_error", {
          status: res.status,
          diagnostic: body || res.statusText,
        });
      }

      const data = (await res.json()) as { translations?: Array<{ text: string }> };
      const translatedXml = data.translations?.[0]?.text ?? "";
      if (!translatedXml.trim()) {
        throw safeTranslationProviderError("provider_empty_response", "empty");
      }

      const translated = parseContextXml(translatedXml, texts.length);
      return Array.isArray(textOrTexts) ? translated : translated[0] ?? "";
    } catch (error) {
      throw normalizeTranslationProviderError(error, "provider_network_error");
    }
  }
}
