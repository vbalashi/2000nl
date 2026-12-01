import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { formatUiMessage } from "@/lib/uiMessages";
import type { AssistantReply } from "@/lib/platform/personalCardAssistantContract";

export const appGuidanceTool = {
  type: "function",
  function: {
    name: "explain_app_action",
    description: "Explain how to exclude a meaning from repetition, how to report an app or card problem, how to find a dictionary by its title, or which words from pasted text the learner can choose for cards. These are app-level requests even with a meaning on screen.",
    parameters: { type: "object", properties: {
      topic: { type: "string", enum: ["exclude_meaning", "report_problem", "find_dictionary", "extract_words"] },
      words: { type:"array", items:{type:"string"}, maxItems:20, description:"extract_words only: up to 20 distinct vocabulary items copied from the passage verbatim, not the surrounding request." },
    }, required: ["topic"], additionalProperties: false },
  },
};

export function appGuidanceReply(args: Record<string, unknown>, language: string, question: string): AssistantReply | null {
  if (Object.keys(args).length !== (args.topic === "extract_words" ? 2 : 1)) return null;
  const catalog = getInterfaceCatalog(language);
  const labels = catalog.features.personalAssistant;
  let message: string;
  switch (args.topic) {
    case "exclude_meaning":
      message = formatUiMessage(labels.appExcludeGuide, { single: catalog.senseCard.known.mark, both: catalog.ui.trainingSession.exclusion.headwordLabel });
      break;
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
