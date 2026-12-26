import catalog from "@/lib/languages/languageCatalog.json";

const key = "2000nl:guest-translation:v1";
const promptKey = "2000nl:guest-translation-prompt:v1";
const languages = new Set(catalog.map(item => item.code));
export type GuestTranslationIntent = { slug: string; language: string };

export function readGuestTranslationLanguage(): string | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    return value?.until > Date.now() && languages.has(value.code) ? value.code : null;
  } catch { return null; }
}

export function saveGuestTranslationLanguage(code: string): void {
  if (!languages.has(code)) return;
  try {
    localStorage.setItem(key, JSON.stringify({ code, until: Date.now() + 86_400_000 }));
  } catch { /* The current card still works without browser storage. */ }
}

export function hasGuestTranslationPrompted(): boolean {
  try { return sessionStorage.getItem(promptKey) === "1"; }
  catch { return false; }
}

export function markGuestTranslationPrompted(): void {
  try { sessionStorage.setItem(promptKey, "1"); }
  catch { /* The current practice can still remember that it asked. */ }
}

// Only the tab initiating sign-in may offer a choice to a new account.
// The server checks the trial, the learner and their current settings.
export function prepareGuestTranslation(slug?: string) {
  try {
    const language = readGuestTranslationLanguage();
    if (slug && language) {
      sessionStorage.setItem(key, JSON.stringify({ slug, language, until: Date.now() + 30 * 60_000 }));
    } else sessionStorage.removeItem(key);
  } catch { /* Sign-in still works without a handoff. */ }
}

export function guestTranslationIntent(slug?: string): GuestTranslationIntent | undefined {
  try {
    const intent = JSON.parse(sessionStorage.getItem(key) || "null");
    if (slug && intent?.slug === slug && intent.until > Date.now() && languages.has(intent.language)) {
      return { slug, language: intent.language };
    }
  } catch { /* An invalid draft can be ignored. */ }
}

export function clearGuestTranslation() {
  try {
    sessionStorage.removeItem(key);
    sessionStorage.removeItem(promptKey);
  } catch { /* Storage is optional. */ }
  try { localStorage.removeItem(key); } catch { /* Storage is optional. */ }
}
