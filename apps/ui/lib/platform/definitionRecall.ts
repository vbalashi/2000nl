import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { escapeRegExp } from "../training/trainingCardText";

// Optional editorial approvals bind a single meaning, spelling and source text.
// A dictionary update cannot silently carry an old omission into a new definition.
let approvals: { path: string; entries: Map<string, string> } | undefined;

export function definitionRecallText(entryId: string, headword: string, definition: string): string | undefined {
  const path = process.env.DICTIONARY_RECALL_FILE?.trim();
  if (!path || !headword.trim()) return;
  if (approvals?.path !== path) {
    const entries = new Map<string, string>();
    try {
      const inventory = JSON.parse(readFileSync(path, "utf8"));
      for (const [id, digest] of Object.entries(inventory)) {
        if (typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest)) entries.set(id, digest);
      }
    } catch {
      // The unmodified dictionary is still usable if this optional file is missing.
      console.warn("definition_recall_inventory_unavailable");
    }
    approvals = { path, entries };
  }
  const expected = approvals.entries.get(entryId);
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
