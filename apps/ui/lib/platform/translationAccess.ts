import { isAudioFilmsWebClient } from "@/lib/connect/audioFilmsClient";
import { sandboxFulfillmentEnabled } from "@/lib/billing/paddleSandboxWebhook";
import { readAssistantAllowances } from "./assistantAllowanceContract";
import { getPlatformServiceSupabase, jsonNoStore, type PlatformPrincipal } from "./serverSupabase";

export function isAudioFilmsTranslationClient(principal: PlatformPrincipal) {
  return principal.authKind === "connected_client"
    && isAudioFilmsWebClient(principal.connectedClientId);
}

const youtubeTextPurposes = new Set(["youtube-phrase-practice", "youtube-span-translation", "youtube-recall"]);

export function enforceAudioFilmsTranslationAccess(principal: PlatformPrincipal, textPurpose?: string) {
  if (process.env.AUDIOFILMS_TRANSLATION_ACCESS_ENABLED !== "1") return false;
  // First-party text requests can address the same account-scoped caption artifacts.
  if (principal.authKind === "first_party") return textPurpose !== undefined && youtubeTextPurposes.has(textPurpose);
  return isAudioFilmsTranslationClient(principal);
}

export function isPontixClient(principal: PlatformPrincipal) {
  return principal.authKind === "connected_client"
    && ["pontix_chrome", "pontix_chrome_reader_test"].includes(principal.connectedClientId ?? "");
}

export function canDiscussReading(principal: PlatformPrincipal) {
  return isPontixClient(principal)
    && principal.scopes.has("platform:read") && principal.scopes.has("platform:write");
}

type TranslationAccess = {
  commercialEnabled: boolean;
  contextTranslation: "allowed" | "premium_required";
  readerDiscussion: "allowed" | "allowance_exhausted";
  aiRepliesRemaining: number | null;
};

function unavailable() {
  return jsonNoStore({ error: "access_unavailable" }, 503);
}

// Use the same signed periods, manual grants and group access as the assistant.
// A translation never reserves an assistant reply, including on a cache miss.
export async function readTranslationAccess(userId: string): Promise<TranslationAccess | Response> {
  try {
    const service = getPlatformServiceSupabase();
    if (service instanceof Response) return unavailable();
    const { data, error } = await service.supabase.rpc("read_assistant_allowances_v1", {
      p_user: userId, p_allow_sandbox: sandboxFulfillmentEnabled(process.env),
    });
    if (error) return unavailable();
    if (data?.commercialEnabled === false) {
      return { commercialEnabled: false, contextTranslation: "allowed", readerDiscussion: "allowed", aiRepliesRemaining: null };
    }
    const allowances = readAssistantAllowances(data);
    if (!allowances) return unavailable();
    return {
      commercialEnabled: true,
      contextTranslation: allowances.premium ? "allowed" : "premium_required",
      readerDiscussion: allowances.premium || allowances.aiRepliesRemaining > 0 ? "allowed" : "allowance_exhausted",
      aiRepliesRemaining: allowances.premium ? null : allowances.aiRepliesRemaining,
    };
  } catch {
    return unavailable();
  }
}

export async function requireContextTranslation(userId: string) {
  const access = await readTranslationAccess(userId);
  if (access instanceof Response) return access;
  return access.contextTranslation === "allowed" ? null : jsonNoStore({ error: "premium_required" }, 403);
}
