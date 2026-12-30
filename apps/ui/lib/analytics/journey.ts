import { parseEntryVital, type EntryVital } from "./entryVitals";

// Fixed vocabulary shared by the UI and the first-party ingestion boundary.
// Accepted steps are server-only. Never add a generic properties parameter.
export const guestActions = [
  "start", "another_set", "show_answer", "learn", "audio", "translation",
  "library", "progress", "games", "change_collection", "exit_training",
  "prompt_save", "prompt_continue", "prompt_back", "sign_in", "login_back",
  "save_progress", "limit_save",
] as const;
export type GuestAction = typeof guestActions[number];
export const guestEvents = [
  "guest_opened", "guest_training_started", "guest_prompt_shown",
  "guest_signin_opened", "guest_signin_completed", "guest_premium_opened", "guest_load_failed",
] as const;
export const limitEvents = [
  "daily_limit_viewed", "premium_offer_viewed", "premium_clicked", "limit_back",
] as const;

export type JourneySignal =
  | EntryVital
  | { event: "app_opened"; source: "landing" | "other" }
  | { event: typeof guestEvents[number] }
  | { event: "guest_action"; action: GuestAction }
  | { event: typeof limitEvents[number]; audience: "guest" | "account" };

export function parseJourneySignal(raw: string): JourneySignal | undefined {
  if (raw.startsWith("app_web_vital:")) return parseEntryVital(raw);
  const [event, value, ...extras] = raw.split(":");
  if (extras.length) return;
  if (event === "app_opened" && (value === "landing" || value === "other")) return { event, source: value };
  const milestone = guestEvents.find(name => name === event);
  if (milestone && value === undefined) return { event: milestone };
  const action = guestActions.find(name => name === value);
  if (event === "guest_action" && action) return { event, action };
  const limit = limitEvents.find(name => name === event);
  if (limit && (value === "guest" || value === "account")) return { event: limit, audience: value };
}
