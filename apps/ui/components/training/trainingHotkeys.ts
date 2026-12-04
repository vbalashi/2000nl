import { getUiMessages } from "@/lib/uiMessages";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";

export const defaultTrainingBindings = {
  answer: ["Space", "ArrowRight"],
  hint: ["I", null],
  details: ["Shift+I", null],
  audio: ["ArrowUp", null],
  translation: ["T", "ArrowDown"],
  search: ["S", null],
  learn: ["ArrowRight", "Enter"],
  again: ["H", "ArrowLeft"],
  hard: ["J", null],
  good: ["K", "ArrowRight"],
  easy: ["L", null],
} satisfies Record<string, [string | null, string | null]>;

export type TrainingHotkeyId = keyof typeof defaultTrainingBindings;
type BindingPair = [string | null, string | null];
export type TrainingBindings = Record<TrainingHotkeyId, BindingPair>;
export const trainingHotkeyIds = Object.keys(defaultTrainingBindings) as TrainingHotkeyId[];
export const ratingHotkeys = { Again: "again", Hard: "hard", Good: "good", Easy: "easy" } as const;

export const overviewKey = "?";
export const badgesKey = "Shift+H";
export const trainingShortcutCardSelector = "[data-training-shortcut-card]";

const questionPhase = 1;
const reviewPhase = 2;
const learnPhase = 4;
const answerPhases = reviewPhase | learnPhase;
const allPhases = questionPhase | answerPhases;
const phases: Record<TrainingHotkeyId, number> = {
  answer: questionPhase, hint: questionPhase,
  details: allPhases, audio: allPhases, search: allPhases, translation: answerPhases,
  learn: learnPhase, again: reviewPhase, hard: reviewPhase, good: reviewPhase, easy: reviewPhase,
};

const keyPattern = /^(?:Shift\+)?(?:[A-Z0-9]|Enter|Space|Arrow(?:Up|Down|Left|Right)|Page(?:Up|Down))$/;
const keySymbols: Record<string, string> = {
  ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓",
  PageUp: "PgUp", PageDown: "PgDn",
};

export function trainingKeyLabel(key: string) {
  const parts = key.split("+");
  return parts.map(part => keySymbols[part] ?? part).join("+");
}

export function readTrainingKey(event: KeyboardEvent) {
  if (event.isComposing || event.key === "Process" || event.ctrlKey || event.altKey || event.metaKey) return null;
  // Keep the physical Shift+/ chord usable when the layout produces another symbol.
  if (event.key === overviewKey || (event.shiftKey && event.code === "Slash")) return overviewKey;

  // Letter positions remain usable when the learner switches to a non-Latin layout.
  let key = event.key;
  if (/^Key[A-Z]$/.test(event.code)) key = event.code.slice(3);
  else if (/^Digit[0-9]$/.test(event.code)) key = event.code.slice(5);
  else if (key === " ") key = "Space";
  else if (/^[a-z]$/i.test(key)) key = key.toUpperCase();
  const binding = event.shiftKey ? `Shift+${key}` : key;
  return keyPattern.test(binding) ? binding : null;
}

export function isAssignableTrainingKey(key: string) {
  return keyPattern.test(key) && key !== badgesKey;
}

export function conflictingTrainingBinding(
  bindings: TrainingBindings,
  action: TrainingHotkeyId,
  slot: number,
  key: string,
) {
  return trainingHotkeyIds.find(candidate =>
    (phases[action] & phases[candidate]) !== 0 &&
    bindings[candidate].some((value, index) => value === key && (action !== candidate || slot !== index))
  );
}

export function compactTrainingBindingPair([primary, alternate]: BindingPair): BindingPair {
  return primary === null ? [alternate, null] : [primary, alternate];
}

export function normalizeTrainingBindings(saved: unknown): TrainingBindings {
  if (!saved || typeof saved !== "object") return defaultTrainingBindings;
  const bindings: TrainingBindings = { ...defaultTrainingBindings, learn: [null, null] };
  let hasSavedLearn = false;
  for (const action of trainingHotkeyIds) {
    const pair = (saved as Record<string, unknown>)[action];
    if (Array.isArray(pair) && pair.length === 2 &&
        pair.every(key => key === null || (typeof key === "string" && isAssignableTrainingKey(key)))) {
      bindings[action] = compactTrainingBindingPair([pair[0], pair[1]]);
      if (action === "learn") hasSavedLearn = true;
    }
  }
  if (!hasSavedLearn) {
    // Older accounts may already use ArrowRight for an action on new answers.
    const [primary, alternate] = defaultTrainingBindings.learn.map(key =>
      key && !conflictingTrainingBinding(bindings, "learn", 0, key) ? key : null);
    bindings.learn = compactTrainingBindingPair([primary, alternate]);
  }
  const hasConflicts = trainingHotkeyIds.some(action => bindings[action].some((key, slot) =>
    key && conflictingTrainingBinding(bindings, action, slot, key)));
  return hasConflicts ? defaultTrainingBindings : bindings;
}

export function areTrainingHotkeysSuspended() {
  return typeof document !== "undefined" && (
    document.querySelector('[data-training-hotkeys-suspended="true"]') !== null ||
    document.querySelector("dialog[open]") !== null
  );
}

export function ignoreTrainingKey(event: KeyboardEvent) {
  return event.defaultPrevented || areTrainingHotkeysSuspended() ||
    (event.target instanceof Element && Boolean(event.target.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="menu"], [role="listbox"], [inert]',
    )));
}

export const trainingNativeActivationSelector = 'button, a[href], summary, [role="button"]';

export function usesNativeSpaceActivation(event: KeyboardEvent) {
  return event.key === " " && event.target instanceof Element &&
    Boolean(event.target.closest(trainingNativeActivationSelector));
}

/** Reuse the actual interface copy in rating previews and controls. */
export function getTrainingRatingLabels(language: OnboardingLanguage) {
  const labels = getUiMessages(language).trainingHotkeys;
  return { Again: labels.again, Hard: labels.hard, Good: labels.good, Easy: labels.easy };
}
