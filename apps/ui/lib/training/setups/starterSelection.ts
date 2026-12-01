import { initializeStarterTraining } from "./client";

const eventName = "dilum:starter-language-selected";

// Preserve explicit picker actions across navigation until the server has processed them.
// No event is inferred from a hydrated default, an owned session or a catalog refresh.
const selections = new Map<string, Set<string>>();

export function announceStarterLanguageSelection(userId: string, languageCode?: string) {
  if (languageCode) {
    const queued = selections.get(userId) ?? new Set<string>();
    queued.add(languageCode);
    selections.set(userId, queued);
  }
  // If the training overview is mounted it owns retries and the resulting refresh.
  // The welcome and Settings screens also work when the overview is unmounted.
  const unhandled = window.dispatchEvent(new CustomEvent(eventName, { detail: userId, cancelable: true }));
  if (unhandled) {
    void initializeStarterTraining(userId, undefined, languageCode, () => {
      if (languageCode) acknowledgeStarterLanguage(userId, languageCode);
    });
  }
}

export function nextStarterLanguage(userId: string): string | undefined {
  return selections.get(userId)?.values().next().value;
}

export function acknowledgeStarterLanguage(userId: string, languageCode: string) {
  const queued = selections.get(userId);
  queued?.delete(languageCode);
  if (!queued?.size) selections.delete(userId);
}

export function onStarterLanguageSelection(userId: string, listener: () => void) {
  const handle = (event: Event) => {
    if ((event as CustomEvent<unknown>).detail === userId) {
      event.preventDefault();
      listener();
    }
  };
  window.addEventListener(eventName, handle);
  return () => window.removeEventListener(eventName, handle);
}
