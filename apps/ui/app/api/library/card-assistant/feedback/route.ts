import { readAssistantAttemptId, readAssistantFailure } from "@/lib/platform/assistantAttempt";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { consumeAudioRateLimit } from "@/lib/audio/audioRateLimit";
import {
  assistantFeedbackAnswerLimit, assistantFeedbackBodyLimit, assistantFeedbackExcerpt, assistantFeedbackQuestionLimit, assistantFeedbackReasons,
  assistantFeedbackSourcesLimit, assistantFeedbackSourceTextLimit, type AssistantFeedbackSource,
} from "@/lib/platform/assistantFeedbackContract";
import { readAssistantFeedbackRef } from "@/lib/platform/assistantFeedbackRef";
import { getAuthenticatedSupabase, getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";

import { kinds, type Suggestion } from "@/lib/platform/personalCardAssistantContract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function text(value: unknown, max: number) {
  return typeof value === "string" && value.length <= max ? value.trim() || null : null;
}

function readSources(value: unknown) {
  if (!Array.isArray(value) || value.length > assistantFeedbackSourcesLimit) return null;
  const sources: AssistantFeedbackSource[] = [];
  for (const item of value) {
    const entryId = text(item?.entryId, 80);
    const dictionary = text(item?.dictionary, 300);
    const word = text(item?.word, 300);
    const definition = text(item?.definition, assistantFeedbackSourceTextLimit);
    const example = text(item?.example, assistantFeedbackSourceTextLimit);
    if (!entryId || !dictionary || !word || !definition) return null;
    sources.push({ entryId, dictionary, word, definition, ...(example ? { example } : {}) });
  }
  return sources;
}

function readHistory(value: unknown) {
  if (!Array.isArray(value) || !value.length) return null;
  const exchanges = [];
  for (const exchange of value) {
    // Older clients attach the original global-chat question, including long subtitle pastes.
    const question = typeof exchange?.question === "string"
      ? assistantFeedbackExcerpt(exchange.question.trim(), assistantFeedbackQuestionLimit) : null;
    const answer = text(exchange?.answer, assistantFeedbackAnswerLimit);
    if (!question) return null;
    const intent = text(exchange?.intent, 80);
    const traceId = readAssistantAttemptId(exchange?.traceId);
    const attemptId = readAssistantAttemptId(exchange?.attemptId);
    if ((exchange?.traceId !== undefined || exchange?.attemptId !== undefined) && (!traceId || !attemptId)) return null;
    const shared = { question, ...(intent ? { intent } : {}), ...(traceId && attemptId ? { traceId, attemptId } : {}) };
    if (exchange?.failure !== undefined) {
      const failure = readAssistantFailure(exchange.failure);
      if (!failure || exchange.answer !== undefined) return null;
      exchanges.push({ ...shared, failure });
      continue;
    }
    if (!answer) return null;
    const revision = text(exchange?.policyRevision, 64);
    const suggestions: Suggestion[] = [];
    if (exchange?.suggestions !== undefined) {
      if (!Array.isArray(exchange.suggestions) || exchange.suggestions.length > 8) return null;
      for (const item of exchange.suggestions) {
        const kind = item?.kind as Suggestion["kind"];
        const content = text(item?.text, 1500);
        if (!kinds.includes(kind) || !content
          || (kind === "nounArticle" && content !== "de" && content !== "het")) return null;
        const replacement = item.replaces;
        const previous = text(replacement?.text, 8000);
        if (replacement !== undefined && (kind !== "example" || !previous ||
          !Number.isInteger(replacement.ordinal) || replacement.ordinal < 1)) return null;
        suggestions.push({ kind, text: content, ...(previous ? {
          replaces: { ordinal: replacement.ordinal, text: previous },
        } : {}) });
      }
    }
    const sources = exchange.sources === undefined ? undefined : readSources(exchange.sources);
    if (sources === null) return null;
    exchanges.push({ ...shared, answer, ...(sources ? { sources } : {}),
      ...(revision && /^[a-f0-9]{64}$/.test(revision) ? { policyRevision: revision } : {}),
      ...(exchange?.suggestions !== undefined ? { suggestions } : {}) });
  }
  return exchanges;
}

export async function POST(request: Request) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({ error: "first_party_required" }, 403);
  const account = auth.principal.userId;
  const rate = consumeAudioRateLimit("assistant-feedback:" + account);
  if (!rate.allowed) return jsonNoStore({ error: "rate_limited" }, 429);

  const parsed = await readBoundedJson(request, assistantFeedbackBodyLimit);
  if ("error" in parsed || !parsed.body || typeof parsed.body !== "object") {
    return jsonNoStore({ error: "invalid_feedback" }, 400);
  }
  const input = parsed.body as Record<string, unknown>;
  const reply = readAssistantFeedbackRef(account, input.replyRef);
  const { vote } = input;
  if (!reply || (vote !== "up" && vote !== "down")) return jsonNoStore({ error: "invalid_feedback" }, 400);

  const reasons: readonly string[] = assistantFeedbackReasons[reply.journey];
  const reason = vote === "down" && typeof input.reason === "string" && reasons.includes(input.reason) ? input.reason : null;
  const comment = vote === "down" ? text(input.comment, 1000) : null;
  const includeHistory = vote === "down" && input.includeHistory === true;
  const history = includeHistory ? readHistory(input.history) : null;
  if (includeHistory && !history) return jsonNoStore({ error: "invalid_history" }, 400);

  const service = getPlatformServiceSupabase();
  if (service instanceof Response) return service;
  const { error } = await service.supabase.from("assistant_reply_feedback").upsert({
    reply_id: reply.id, user_id: account, journey: reply.journey, language_code: reply.language,
    vote, reason, comment, chat_history: history, excerpt_question: null, excerpt_answer: null,
    updated_at: new Date().toISOString(),
  }, { onConflict: "reply_id" });
  return error ? jsonNoStore({ error: "feedback_unavailable" }, 503) : jsonNoStore({ saved: true });
}
