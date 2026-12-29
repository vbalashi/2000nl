import { publicDestination } from "@/lib/collections/publicDestination";
import type { GuestRegistration } from "@/lib/admission/contract";

const visitKey = "2000nl:guest-visit:v1";
const pendingKey = "2000nl:guest-registration:v1";
const dismissedKey = (userId: string) => pendingKey + ":dismissed:" + encodeURIComponent(userId);
const lifetime = 30 * 60_000;

// A tab-local UI hint only. The server independently verifies the learner and
// meters the trial. It must never use this time for access or importing words.
export function recordGuestVisit(serverDate: string | null) {
  try {
    const issued = Date.parse(serverDate ?? "");
    const now = Number.isFinite(issued) ? issued : Date.now();
    const previous = Number(guestVisitStartedAt());
    if (!previous || previous > now || now - previous >= 86_400_000) {
      sessionStorage.setItem(visitKey, String(now));
    }
  } catch { /* Language adoption also identifies a new account without storage. */ }
}

export function guestVisitStartedAt() {
  try {
    const value = sessionStorage.getItem(visitKey);
    return value && /^\d{13}$/.test(value) ? value : null;
  } catch { return null; }
}

export function dismissGuestRegistration(userId: string) {
  try { localStorage.setItem(dismissedKey(userId), "1"); } catch { /* Optional. */ }
  try {
    if (JSON.parse(sessionStorage.getItem(pendingKey) ?? "null")?.userId === userId) {
      sessionStorage.removeItem(pendingKey);
    }
  } catch { /* Optional. */ }
}

// Adoption is a single-use operation. Keep its result through a preferences
// retry or refresh while the authenticated learner decides whether to tour.
export function pendingGuestRegistration(userId: string, slug: string, registration?: GuestRegistration) {
  try { if (localStorage.getItem(dismissedKey(userId))) return; } catch { /* Optional. */ }
  try {
    const saved = JSON.parse(sessionStorage.getItem(pendingKey) ?? "null");
    if (saved?.userId === userId && saved.until > Date.now() &&
        typeof saved.slug === "string" && publicDestination(saved.slug) &&
        typeof saved.translationAdopted === "boolean" &&
        (!registration?.translationAdopted || saved.translationAdopted)) {
      return { slug: saved.slug as string, registration: { translationAdopted: saved.translationAdopted as boolean } };
    }
  } catch { /* Ignore malformed or unavailable storage. */ }
  if (typeof registration?.translationAdopted !== "boolean") return;
  try {
    sessionStorage.setItem(pendingKey, JSON.stringify({ ...registration, userId, slug, until: Date.now() + lifetime }));
  } catch { /* The current session can still show the offer. */ }
  return { slug, registration };
}

export function finishGuestVisit() {
  try { sessionStorage.removeItem(visitKey); } catch { /* Optional. */ }
}

export function forgetGuestRegistration() {
  try { sessionStorage.removeItem(pendingKey); } catch { /* Optional. */ }
}
