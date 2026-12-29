import { guestVisitStartedAt } from "@/lib/guest/registration";
import type { GuestTranslationIntent } from "@/lib/guest/translationPreference";
import type { AdmissionState } from "./contract";

export function setGuestTimezoneHeader(headers: Headers) {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (timezone) headers.set("X-Guest-Timezone", timezone);
}

export async function requestAdmission(token: string, guest?: GuestTranslationIntent): Promise<AdmissionState> {
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  setGuestTimezoneHeader(headers);
  const guestVisit = guestVisitStartedAt();
  if (guestVisit) headers.set("X-Guest-Opened", guestVisit);
  if (guest) {
    headers.set("X-Guest-Collection", guest.slug);
    headers.set("X-Guest-Translation", guest.language);
  }
  const response = await fetch("/api/admission", { method: "POST", headers, cache: "no-store" });
  if (!response.ok) throw new Error("Не удалось проверить доступ");
  const data = await response.json() as AdmissionState;
  if (typeof data.enabled !== "boolean" || !["approved", "pending", "rejected", "revoked", "unconfirmed"].includes(data.status)) throw new Error("Некорректный ответ проверки доступа");
  return data;
}
