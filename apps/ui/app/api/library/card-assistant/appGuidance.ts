import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { formatUiMessage } from "@/lib/uiMessages";
import type { AssistantReply } from "@/lib/platform/personalCardAssistantContract";

export const appGuidanceTool = {
  type: "function",
  function: {
    name: "explain_app_action",
    description: "Explain how to exclude a meaning from repetition, how to report an app or card problem (report_problem), or open the feedback form when the learner wants to send feedback or report a problem (open_feedback), how to find a dictionary by its title, or which words from pasted text the learner can choose for cards. These are app-level requests even with a meaning on screen.",
    parameters: { type: "object", properties: {
      topic: { type: "string", enum: ["exclude_meaning", "open_feedback", "report_problem", "find_dictionary", "extract_words"] },
      feedbackDraft: {type:"string", description:"open_feedback only: copy an exact contiguous excerpt describing the issue or suggestion from the latest user message. Omit for a general request. Never include chat history or invented details."},
      words: { type:"array", items:{type:"string"}, maxItems:20, description:"extract_words only: up to 20 distinct vocabulary items copied from the passage verbatim, not the surrounding request." },
    }, required: ["topic"], additionalProperties: false },
  },
};

const exclusionRequests = [
  /^(?:где |как )?(?:мне )?(?:исключить|исключи|убрать|убери) (?:это слово|эту карточку|это значение|слово) из повторени(?:я|й)$/iu,
  /^(?:(?:where|how) (?:do|can) i )?(?:exclude|remove) (?:this|the) (?:word|card|meaning) from (?:repetition|review|practice)$/iu,
  /^(?:(?:де|як) (?:мені )?)?(?:виключити|виключи|прибрати|прибери) (?:це слово|цю картку|це значення) (?:з|із) повторення$/iu,
  /^(?:(?:hoe|waar) kan ik (?:dit woord|deze (?:kaart|betekenis)) (?:uitsluiten van|verwijderen uit) (?:de )?herhaling|sluit (?:dit woord|deze (?:kaart|betekenis)) uit van (?:de )?herhaling)$/iu,
];
const feedbackRequests = [
  /^(?:(?:я )?хочу (?:отправить|оставить|написать) отзыв|(?:открой|откройте) (?:форму (?:отзыва|обратной связи)|обратную связь)|(?:я )?хочу сообщить (?:о проблеме|об ошибке))$/iu,
  /^(?:(?:i(?: want to| would like to|'d like to) )?(?:(?:send|leave|give|submit) (?:some |my )?feedback|report (?:a problem|a bug))|(?:please )?open (?:the )?feedback(?: form)?)$/iu,
  /^(?:(?:я )?хочу (?:надіслати|залишити|написати) відгук|відкрий(?:те)? форму (?:відгуку|зворотного зв’язку)|(?:я )?хочу повідомити про (?:проблему|помилку))$/iu,
  /^(?:ik wil (?:feedback (?:geven|sturen|versturen)|een probleem melden)|open (?:het )?feedbackformulier)$/iu,
];

function feedbackDescription(excerpt: string) {
  // A separate request to review the recipient or confirm sending is addressed to the assistant.
  const deliveryInstruction = /(?:[.!?]\s+|\n+)(?:покажи(?:те)?,?\s+кому (?:ты |вы )?отправ|покажи(?:те)? (?:адресата|получателя)|дождись моего подтверждения|покажи,?\s+кому (?:ти )?надішлеш|дочекайся мого підтвердження|show me (?:who|whom) you|wait for my confirmation|laat (?:me )?zien (?:aan )?wie|wacht op mijn bevestiging)/iu;
  return excerpt.split(deliveryInstruction, 1)[0].trim().slice(0,5000);
}

export function explicitAppGuidance(question: string) {
  const request = question.trim().replace(/[.!?]+$/u, "").trim();
  if (exclusionRequests.some(pattern => pattern.test(request))) return {topic:"exclude_meaning"};
  const split = /^([^:\n.!?—]+?)(?:\s*(?:[:—\n]|[.!?](?=\s|$))\s*([\s\S]*))?$/u.exec(question.trim());
  const command = split?.[1].replace(/[.!?]+$/u, "").trim();
  if (command && feedbackRequests.some(pattern => pattern.test(command))) {
    return {topic:"open_feedback", feedbackDraft:split?.[2]?.trim() ?? ""};
  }
  return null;
}

export function appGuidanceReply(args: Record<string, unknown>, language: string, question: string, canOpenExclusion = false): AssistantReply | null {
  const allowed = args.topic === "extract_words" ? ["topic","words"] : args.topic === "open_feedback" ? ["topic","feedbackDraft"] : ["topic"];
  if (Object.keys(args).some(key => !allowed.includes(key))) return null;
  const catalog = getInterfaceCatalog(language);
  const labels = catalog.features.personalAssistant;
  let message: string;
  switch (args.topic) {
    case "exclude_meaning":
      if (canOpenExclusion) return {mode:"provider", message:labels.excludeMeaningGuide, appAction:"exclude_meaning", searched:false, suggestions:[]};
      message = formatUiMessage(labels.appExcludeGuide, { single: catalog.senseCard.known.mark, both: catalog.ui.trainingSession.exclusion.headwordLabel });
      break;
    case "open_feedback": {
      const excerpt = typeof args.feedbackDraft === "string" ? args.feedbackDraft.trim() : "";
      const feedbackDraft = excerpt && question.includes(excerpt) ? feedbackDescription(excerpt) : "";
      return {mode:"provider", message:labels.openFeedbackGuide, appAction:"open_feedback", feedbackDraft, searched:false, suggestions:[]};
    }
    case "report_problem":
      message = formatUiMessage(labels.appFeedbackGuide, { action: catalog.senseCard.report });
      break;
    case "find_dictionary":
      message = labels.appDictionaryGuide;
      break;
    case "extract_words": {
      if (!Array.isArray(args.words) || args.words.length > 20) return null;
      const normalize = (text: string) => text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}’'-]+/gu, " ").trim();
      const text = " " + normalize(question) + " ";
      const words = new Map<string,string>();
      for (const word of args.words) {
        if (typeof word !== "string" || word.length > 80 || !/^[\p{L}\p{M}]+(?:[-’' ]+[\p{L}\p{M}]+)*$/u.test(word)) continue;
        const key = normalize(word);
        if (!words.has(key) && text.includes(" " + key + " ")) words.set(key, word);
      }
      if (!words.size) return null;
      message = formatUiMessage(labels.appTextWords, {words:[...words.values()].join(", ")});
      break;
    }
    default:
      return null;
  }
  return { mode: "provider", message, suggestions: [], searched: false };
}
