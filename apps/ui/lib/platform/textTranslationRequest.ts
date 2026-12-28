import { readerWordLimit } from "./readerLimits";
import { modelRequest } from "../providers/modelRequest";
import { textResult, readerDimensions } from "../providers/textUsage";
import type { AuthenticatedSupabase } from "./serverSupabase";
import {
  canDiscussReading, enforceAudioFilmsTranslationAccess,
  isPontixClient, requireContextTranslation,
} from "./translationAccess";
import { captionTokens, MAX_CAPTION_TOKENS } from "@/lib/translation/captionAlignment";
import { parseReaderRequest, readerTranslation } from "@/lib/translation/readerTranslation";
import type { NextRequest } from "next/server";
import crypto from "node:crypto";
import { getAuthenticatedSupabase, jsonNoStore, requirePlatformScope, withPlatformCors } from "@/lib/platform/serverSupabase";
import { asString } from "@/lib/platform/platformApi";
import { readTextTranslation, safeTextTranslation, TEXT_TRANSLATION_POLICY_VERSION } from "@/lib/translation/safeTextTranslation";
import { readProviderJson, assertProviderInput, assertTranslationPurpose, providerErrorResponse } from "@/lib/providers/providerSafety";

const hash = (text: string) => crypto.createHash("sha256").update(text).digest("hex");
export async function handleTextTranslation(request: NextRequest, mode: "lookup" | "translate") {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return withPlatformCors(request, auth);
  return modelRequest(auth, mode, () => translate(request, mode, auth));
}
async function translate(request: NextRequest, mode: "lookup" | "translate", auth: AuthenticatedSupabase) {
  const reply = (payload: unknown, status = 200) => {
    textResult(payload);
    const response = withPlatformCors(request, jsonNoStore(payload, status));
    const retry = payload && typeof payload === "object" && "retryAfterMs" in payload ? payload.retryAfterMs : null;
    if (typeof retry === "number" && retry > 0) response.headers.set("Retry-After", String(Math.ceil(retry / 1000)));
    return response;
  };
  const scopeError = requirePlatformScope(auth, "platform:write");
  if (scopeError) return withPlatformCors(request, scopeError);
  let body;
  try { body = await readProviderJson(request, "translation"); } catch (error) { const failure = providerErrorResponse(error); return reply(failure.payload, failure.status); }
  // Structured Reader requests never fall through to a plain translation.
  // The lookup endpoint is read-only and cannot acquire a Reader lease.
  if (body && Object.hasOwn(body, "format")) {
    if (mode === "lookup") return reply({ error: "unsupported_lookup_format" }, 400);
    if (auth.principal.authKind === "connected_client" && !isPontixClient(auth.principal)) {
      return reply({ error: "unsupported_reader_client" }, 403);
    }
    try {
      const limit = await readerWordLimit(auth.user.id);
      const selection = parseReaderRequest(body, limit);
      readerDimensions(selection.words.length, limit, selection.targets.length, true);
      const denied = await requireContextTranslation(auth.user.id);
      if (denied) return withPlatformCors(request, denied);
      const result = await readerTranslation(auth.user.id, selection);
      return reply(result.status === "ready" && canDiscussReading(auth.principal)
        ? { ...result, discussion: "v1" } : result);
    } catch (error) {
      const failure = providerErrorResponse(error);
      return reply(failure.payload, failure.status);
    }
  }
  // A missing discriminator must not turn a selection into a paid plain translation.
  if (body && (Object.hasOwn(body, "start") || Object.hasOwn(body, "targets") ||
      (asString(body.purpose) === "pontix-phrase" && Object.hasOwn(body, "alignment")))) {
    return reply({ status: "failed", error: "invalid_reader_selection" }, 400);
  }
  const text = asString(body?.text);
  if (!text) return reply({ error: "missing_text" }, 400);
  const sourceLanguageCode = asString(body?.sourceLanguageCode) ?? "auto";
  const purpose = asString(body?.purpose) ?? "youtube-phrase-practice";
  // Bind the profile to the authenticated client, including requests that omit purpose.
  const reader = purpose === "pontix-phrase";
  if (auth.principal.authKind === "connected_client" && reader !== isPontixClient(auth.principal)) {
    return reply({ error: "unsupported_reader_client" }, 403);
  }
  // Legacy Pontix results also expire. The generic cache read has no TTL check.
  if (mode === "lookup" && reader) return reply({ error: "unsupported_lookup_format" }, 400);
  const contextText = asString(body?.contextText);
  try {
    assertTranslationPurpose(purpose);
    assertProviderInput("translation", [text, ...(contextText ? [contextText] : [])]);
  } catch (error) { const failure = providerErrorResponse(error); return reply(failure.payload, failure.status); }
  let targetLanguageCode = asString(body?.targetLanguageCode);
  if (!targetLanguageCode) {
    const { data, error } = await auth.supabase.from("user_settings").select("translation_lang").eq("user_id", auth.user.id).maybeSingle();
    if (error) return reply({ error: "translation_preference_failed" }, 500);
    targetLanguageCode = data?.translation_lang ?? "en";
  }
  if (targetLanguageCode === "off") return reply({ error: "translation_disabled" }, 400);
  const target = (targetLanguageCode ?? "en").trim().replaceAll("_", "-").toLowerCase();
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/.test(target) || (sourceLanguageCode !== "auto" && !/^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8}){0,3}$/.test(sourceLanguageCode))) return reply({ error: "invalid_language" }, 400);
  // Use the verified registration for every AudioFilms purpose, including lookup and legacy plain.
  if (reader || enforceAudioFilmsTranslationAccess(auth.principal, purpose)) {
    const denied = await requireContextTranslation(auth.user.id);
    if (denied) return withPlatformCors(request, denied);
  }
  if (reader) {
    const words = text.match(/[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*/gu)?.length ?? 0;
    readerDimensions(words, await readerWordLimit(auth.user.id), 1, false);
  }
  // Context can disambiguate a quotation. Only the current text owns token
  // indices. A span translation never opts into whole-caption alignment.
  const format = body?.alignment === "caption-v1" && purpose === "youtube-phrase-practice"
    && captionTokens(text).length <= MAX_CAPTION_TOKENS ? { alignment: "caption-v1" as const } : {};
  const sourceTextHash = hash(text), contextTextHash = contextText ? hash(contextText) : null;
  // Account-scoped identity: private text artifacts cannot become another account's cache hit.
  const translationId = hash(JSON.stringify({ accountId: auth.user.id, sourceTextHash, contextTextHash, sourceLanguageCode, targetLanguageCode: target, purpose, ...format, translationPolicyVersion: TEXT_TRANSLATION_POLICY_VERSION }));
  const base = { translationId, sourceTextHash, ...(contextTextHash ? { contextTextHash } : {}), sourceLanguageCode, targetLanguageCode: target, translationPolicyVersion: TEXT_TRANSLATION_POLICY_VERSION };
  try {
    const input = { texts: [text], sourceLanguageCode, targetLanguageCode: target, purpose, contextText, ...format };
    if (mode === "lookup") {
      const cached = await readTextTranslation(auth.user.id, input);
      return cached
        ? reply({ status: "ready", cached: true, ...cached })
        : reply({ status: "missing", cached: false });
    }
    const work = await safeTextTranslation(auth.user.id, "text", input);
    if (work.status === "pending") return reply({ ...base, status: "pending", cached: false, retryAfterMs: work.retryAfterMs });
    const result = work.result;
    return reply({ ...base, status: "ready",
      ...(purpose === "pontix-phrase" && canDiscussReading(auth.principal) && { discussion: "v1" }),
      cached: work.cached, translatedText: result.translations[0],
      ...(result.alignment && { alignment: result.alignment }),
      ...(result.literalTranslations[0] ? { literalTranslatedText: result.literalTranslations[0] } : {}),
      ...(result.note ? { translatorComment: result.note } : {}), providerUsed: result.providerUsed, usedFallback: result.usedFallback });
  } catch (error) { const failure = providerErrorResponse(error); return reply({ ...base, cached: false, ...failure.payload }, failure.status); }
}
