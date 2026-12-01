import { initializeStarterTraining } from "./client";

const eventName = "dilum:starter-language-selected";

// Keep each tab's explicit picker actions until the server acknowledges them.
// Account-scoped session storage survives reload without sharing a queue between tabs.
const selections = new Map<string, Set<string>>();
const storageKey = (userId: string) => `2000nl.starter-language-queue.v1.${userId}`;
const validLanguage = (code: unknown): code is string =>
  typeof code === "string" && code.length <= 35 && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(code);

function queuedSelections(userId: string): Set<string> {
  const cached = selections.get(userId);
  if (cached) return cached;
  const queued = new Set<string>();
  try {
    const raw = window.sessionStorage.getItem(storageKey(userId));
    if (raw) {
      const codes: unknown = JSON.parse(raw);
      if (Array.isArray(codes)) {
        for (const code of codes) if (validLanguage(code)) queued.add(code);
      }
    }
  } catch { /* The in-memory queue remains available when storage is blocked. */ }
  selections.set(userId, queued);
  return queued;
}

function persistSelections(userId: string, queued: Set<string>) {
  try {
    if (queued.size) window.sessionStorage.setItem(storageKey(userId), JSON.stringify([...queued]));
    else window.sessionStorage.removeItem(storageKey(userId));
  } catch { /* Retries in the open tab continue from memory. */ }
}

export function announceStarterLanguageSelection(userId: string, languageCode?: string) {
  if (languageCode) {
    const queued = queuedSelections(userId);
    queued.add(languageCode);
    persistSelections(userId, queued);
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
  return queuedSelections(userId).values().next().value;
}

export function acknowledgeStarterLanguage(userId: string, languageCode: string) {
  const queued = queuedSelections(userId);
  if (queued.delete(languageCode)) persistSelections(userId, queued);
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
