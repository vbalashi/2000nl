import { readFileSync, writeFileSync, renameSync, mkdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { parseAssistantPolicy } from "../lib/platform/assistantPolicy.ts";

const [directory, action, input] = process.argv.slice(2);
if (!directory || !input || !["publish", "rollback"].includes(action)) {
  throw new Error("Usage: node assistant-policy.mts DIR publish FILE | DIR rollback SHA256");
}
const revisions = join(directory, "revisions");
if (action === "rollback" && !/^[a-f0-9]{64}$/.test(input)) throw new Error("Invalid rollback revision");
const bytes = readFileSync(action === "publish" ? input : join(revisions, input + ".json"));
const { revision } = parseAssistantPolicy(bytes);
if (action === "rollback" && revision !== input) throw new Error("Rollback revision digest mismatch");

mkdirSync(revisions, { recursive: true, mode: 0o700 });
const archived = join(revisions, revision + ".json");
try {
  writeFileSync(archived, bytes, { mode: 0o600, flag: "wx", flush: true });
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !readFileSync(archived).equals(bytes)) throw error;
}
const temporary = join(directory, ".active-" + randomUUID());
try {
  writeFileSync(temporary, bytes, { mode: 0o640, flag: "wx", flush: true });
  renameSync(temporary, join(directory, "active.json"));
} finally {
  try { unlinkSync(temporary); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
console.log(revision);
