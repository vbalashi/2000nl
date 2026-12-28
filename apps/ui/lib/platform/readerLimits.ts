import { readFile } from "node:fs/promises";

export const DEFAULT_READER_WORDS = 60;
export const MAX_READER_WORDS = 100;
const valid = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= MAX_READER_WORDS;

// Optional operator-owned JSON, outside the web root. Re-read per access/translation
// so an experiment can be stopped without rebuilding either client or server.
export async function readerWordLimit(accountId: string): Promise<number> {
  const configured = Number(process.env.PONTIX_ALIGNMENT_WORDS);
  const fallback = valid(configured) ? configured : DEFAULT_READER_WORDS;
  try {
    const file = process.env.PONTIX_ALIGNMENT_CONFIG_FILE;
    const raw = file ? await readFile(file, "utf8")
      : process.env.PONTIX_ALIGNMENT_CONFIG ?? await readFile("/diagnostics/pontix-alignment.json", "utf8");
    if (!raw) return fallback;
    const config = JSON.parse(raw);
    const limit = valid(config?.default) ? config.default : fallback;
    const accounts = config?.accounts;
    if (accounts && Object.hasOwn(accounts, accountId) && valid(accounts[accountId])) return accounts[accountId];
    return limit;
  } catch {
    // Never log a private configuration path, JSON contents or an account identifier.
    return fallback;
  }
}
