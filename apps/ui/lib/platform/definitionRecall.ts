import { createHash } from "node:crypto";
import { readSenseInventory } from "./dictionarySenseInventory";
import type { DictionaryLookupPayload } from "./lookupService";
import { escapeRegExp } from "../training/trainingCardText";

// Optional editorial approvals bind a single meaning, spelling and source text.
// A dictionary update cannot silently carry an old omission into a new definition.
let approvals: { path: string; find: ReturnType<typeof readSenseInventory> } | undefined;

export function definitionRecallText(entryId: string, headword: string, definition: string, entry?: DictionaryLookupPayload): string | undefined {
  const path = process.env.DICTIONARY_RECALL_FILE?.trim();
  if (!path || !headword.trim()) return;
  if (approvals?.path !== path) {
    try {
      approvals = { path, find: readSenseInventory(path, "recall") };
    } catch {
      // The unmodified dictionary is still usable if this optional file is missing.
      console.warn("definition_recall_inventory_unavailable");
      approvals = { path, find: () => undefined };
    }
  }
  const expected = approvals.find(entryId, entry);
  if (!expected) return;
  const word = headword.normalize("NFC").trim();
  const text = definition.normalize("NFC");
  if (createHash("sha256").update(JSON.stringify([word, text])).digest("hex") !== expected) return;

  // Allow closing quotes but never split a compound, an apostrophe or a longer word.
  const token = String.raw`[\p{L}\p{M}\p{N}]`;
  const pattern = new RegExp(`(?<!${token}['’-]?)${escapeRegExp(word)}(?!['’-]?${token})`, "giu");
  const masked = text.replace(pattern, "…").replace(/…\.$/u, "…");
  return masked !== text ? masked : undefined;
}
