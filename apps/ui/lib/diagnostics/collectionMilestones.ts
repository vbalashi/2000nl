// The entire wire vocabulary. Never forward event detail, URLs or identifiers.
export const collectionMilestones = [
  "opened", "returned", "closed", "first_step", "fifth_step",
  "account_opened", "signed_in", "new_account", "login", "first_account_step",
  "initial_setup", "existing_setup", "daily_limit",
] as const;
export type CollectionMilestone = typeof collectionMilestones[number];

export function isCollectionMilestone(value: unknown): value is CollectionMilestone {
  return typeof value === "string" && collectionMilestones.some(name => name === value);
}

// A successful OTP or provider callback can be followed by a new component
// tree. Carry only the outcome, in memory, until the account page opens.
let pending: { name: CollectionMilestone; until: number } | undefined;

export function noteCollectionLogin(user?: {
  email_confirmed_at?: string;
  last_sign_in_at?: string;
} | null) {
  const confirmed = Date.parse(user?.email_confirmed_at ?? "");
  const signedIn = Date.parse(user?.last_sign_in_at ?? "");
  // Supabase confirms the address on the first passwordless sign-in. This is
  // an estimate. Missing timestamps stay unclassified.
  const difference = Math.abs(signedIn - confirmed);
  const name = !Number.isFinite(difference) ? "signed_in" : difference < 2000 ? "new_account" : "login";
  pending = { name, until: Date.now() + 120_000 };
}

export function takeCollectionLogin(): CollectionMilestone {
  const result = pending;
  pending = undefined;
  return result && result.until > Date.now() ? result.name : "account_opened";
}
