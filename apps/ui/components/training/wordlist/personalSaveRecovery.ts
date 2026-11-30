import { readPersonalEditor, readPersonalSaveReceipt } from "@/lib/training/personalArticleClient";

const storageKey = (userId: string, anchor: string) =>
  "2000nl.personal-save.v1." + JSON.stringify([userId, anchor]);
function pendingId(userId: string, anchor: string) {
  try {
    return sessionStorage.getItem(storageKey(userId, anchor));
  } catch {
    return null;
  }
}

/** Only the owner's operation ID is persisted for edits to already-saved material. */
export function rememberPersonalSave(userId: string | undefined, anchor: string | undefined, id: string) {
  if (!userId || !anchor) return;
  try {
    sessionStorage.setItem(storageKey(userId, anchor), id);
  } catch {
    /* Open draft owns recovery. */
  }
}
export function forgetPersonalSave(userId: string | undefined, anchor: string | undefined, id: string) {
  if (!userId || !anchor || pendingId(userId, anchor) !== id) return;
  try {
    sessionStorage.removeItem(storageKey(userId, anchor));
  } catch {
    /* Re-reading a receipt is safe. */
  }
}

export async function openPersonalEditor(userId: string, anchor: string) {
  let snapshot = await readPersonalEditor(anchor);
  let recovery: "confirmed" | "unknown" | undefined;
  for (const sense of snapshot.senses) {
    const id = pendingId(userId, sense.entryId);
    if (!id) continue;
    const receipt = await readPersonalSaveReceipt(id);
    if (receipt) {
      // Re-read after the receipt: its commit may have landed after the initial snapshot.
      snapshot = await readPersonalEditor(anchor);
      recovery ??= "confirmed";
      forgetPersonalSave(userId, sense.entryId, id);
    } else {
      // This read can race the original request. Subsequent writes still use CAS.
      recovery = "unknown";
    }
  }
  return { snapshot, recovery };
}
