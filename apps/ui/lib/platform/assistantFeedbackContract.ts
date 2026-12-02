import type { AssistantAttempt, AssistantFailureReason } from "./assistantAttempt";
import type { SourceHit, Suggestion } from "./personalCardAssistantContract";

export type AssistantFeedbackVote = "up" | "down";
export type AssistantFeedbackJourney = "search" | "draft";

export const assistantFeedbackReasons = {
  search: ["wrongMeaning", "unrelated", "notFound"],
  draft: ["wrongMeaning", "unrelated", "example", "save"],
} as const;

export type AssistantFeedbackReason = typeof assistantFeedbackReasons[AssistantFeedbackJourney][number];

export const assistantFeedbackBodyLimit = 2 * 1024 * 1024;
export const assistantFeedbackQuestionLimit = 1500;
export const assistantFeedbackAnswerLimit = 6000;

export const assistantFeedbackSourcesLimit = 12;
export const assistantFeedbackSourceTextLimit = 1500;
export type AssistantFeedbackSource = Omit<SourceHit, "dictionaryId">;

export type AssistantFeedbackExchange = { question: string; intent?: string } & Partial<AssistantAttempt> & (
  | { answer: string; policyRevision?: string; suggestions?: Suggestion[]; sources?: AssistantFeedbackSource[] }
  | { failure: AssistantFailureReason }
);

export function assistantFeedbackExcerpt(value: string, limit: number) {
  if (value.length <= limit) return value;
  // Avoid splitting a supplementary Unicode character at the excerpt boundary.
  return value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

export function serializeAssistantFeedback(
  feedback: { vote: AssistantFeedbackVote; replyRef: string; comment?: string },
  exchanges: AssistantFeedbackExchange[],
) {
  if (!exchanges.length) return JSON.stringify(feedback);
  const envelope = { ...feedback, includeHistory: true, history: [] };
  const encoder = new TextEncoder();
  let remaining = assistantFeedbackBodyLimit - encoder.encode(JSON.stringify(envelope)).length;
  const history: AssistantFeedbackExchange[] = [];
  // Preserve the most recent exchanges and keep room for the complete comment.
  for (let index = exchanges.length - 1; index >= 0; index--) {
    const exchange = exchanges[index];
    const projected = { ...exchange, question: assistantFeedbackExcerpt(exchange.question, assistantFeedbackQuestionLimit) };
    if ("answer" in projected) projected.answer = assistantFeedbackExcerpt(projected.answer, assistantFeedbackAnswerLimit);
    const bytes = encoder.encode(JSON.stringify(projected)).length + (history.length ? 1 : 0);
    if (bytes > remaining) break;
    remaining -= bytes;
    history.push(projected);
  }
  return JSON.stringify(history.length ? { ...envelope, history: history.reverse() } : feedback);
}
