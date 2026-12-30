import { readBrowserSessionBeforeDeadline } from "./browserSession";
import { removeFinishedDiagnosticReports } from "@/lib/feedback/diagnosticReportClient";
import { nextStarterLanguage } from "@/lib/training/setups/starterSelection";
import { withRemovableGradeHistory } from "@/lib/training/trainingGradeOutbox";

type RemovalResult = "removed" | "pending" | "failed";

function keys(store: Storage) {
  return Array.from({ length: store.length }, (_, i) => store.key(i)).filter((key): key is string => key !== null);
}

// Never infer ownership from a substring, an email address or the current tab.
function deviceRecords(userId: string) {
  const id = encodeURIComponent(userId);
  const scope = "[" + JSON.stringify(userId) + ",";
  const local = [
    `2000nl:training-session:${userId}`, `2000nl:last-selected-training:${userId}`,
    `2000nl.last-search-chat.v1.${userId}`, `2000nl:recent-collections:${userId}`,
    `2000nl:library-recent:${userId}`, `2000nl:training-shortcuts:v1:${userId}`,
    `2000nl.assistant-allowance-dismissed.v1.${userId}`, `2000nl:onboarding:v1:${id}`,
    `2000nl:guest-registration:v1:dismissed:${id}`,
    `2000nl:releases:${userId}:seen`, `2000nl:releases:${userId}:dismissed`,
    ...keys(localStorage).filter(key => key.startsWith(`2000nl:words:${userId}:`) ||
      key.startsWith(`2000nl:last-selected-training:${userId}:`)),
  ];
  const tab = [`2000nl.pending-share-preview.v1.${id}`];
  const pending = new Set([
    `2000nl.starter-language-queue.v1.${userId}`,
    `words-bulk-confirm:${id}`, `words-known-confirm:${id}`,
    ...["collection-copy", "label-organization", "owner-share", "share-accept", "unsubscribe"]
      .map(kind => `2000nl.pending-${kind}.v1.${id}`),
  ]);

  for (const key of keys(sessionStorage)) {
    if (pending.has(key) || key.startsWith(`2000nl:entry-copy:${userId}:`) ||
        key.startsWith("2000nl.personal-save.v1." + scope) ||
        key.startsWith(`2000nl.pending-collection-composition.v1.${id}.`) ||
        key.startsWith(`2000nl.pending-label-create.v1.${id}.`) ||
        key.startsWith(`2000nl.pending-label-share.v1.${id}.`)) return null;
    if (key.startsWith(`2000nl.own-note-draft.v1.${id}.`)) {
      const note = JSON.parse(sessionStorage.getItem(key) ?? "null");
      if (note?.userId !== userId || note.sent !== false) return null;
      tab.push(key);
    }
    if (key.startsWith("2000nl.personal-card-drafts.v1." + scope)) {
      if (!key.includes("].saved.")) {
        const drafts = JSON.parse(sessionStorage.getItem(key) ?? "null");
        if (!Array.isArray(drafts) || drafts.some(draft => draft.pending || draft.recovery === "unknown")) return null;
      }
      tab.push(key);
    }
    if (key.startsWith("2000nl.search-chat.v1." + scope) || key.startsWith(`2000nl:words:${userId}:`)) tab.push(key);
  }
  // A blocked write can leave an unacknowledged choice only in memory.
  return nextStarterLanguage(userId) === undefined ? { local, tab } : null;
}

function remove(store: Storage, keys: string[]) {
  for (const key of keys) {
    store.removeItem(key);
    if (store.getItem(key) !== null) throw new Error("device_data_removal_failed");
  }
}

export async function removeDeviceData(
  userId: string, isCurrent: () => boolean, signOut: () => Promise<void> | void,
): Promise<RemovalResult> {
  const currentUser = async () => {
    const { data, error } = await readBrowserSessionBeforeDeadline();
    return !error && data.session?.user.id === userId && isCurrent() ? data.session.user : null;
  };
  try {
    if (!userId || !await currentUser()) return "failed";
    return await withRemovableGradeHistory<RemovalResult>(userId, async grades => {
      if (!isCurrent() || !deviceRecords(userId)) return "pending";
      if (!await removeFinishedDiagnosticReports(userId, isCurrent)) return "pending";
      const user = await currentUser();
      if (!user) return "failed";
      const records = deviceRecords(userId);
      if (!records) return "pending";
      remove(localStorage, [...grades, ...records.local]);
      remove(sessionStorage, records.tab);
      // This login hint is shared between accounts, so require an exact verified match.
      const otpKey = "auth:pendingOtpEmail";
      if (user.email_confirmed_at && user.email && localStorage.getItem(otpKey) === user.email) {
        remove(localStorage, [otpKey]);
      }
      await signOut();
      const { data, error } = await readBrowserSessionBeforeDeadline();
      return !error && data.session === null ? "removed" : "failed";
    });
  } catch {
    return "failed";
  }
}
