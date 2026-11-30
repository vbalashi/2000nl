import { open } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";

const maxBytes = 128 * 1024;
const refreshMs = 5000;
type Policy = { revision: string; common: string; prompts: Record<string, string> };
const validText = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

export function parseAssistantPolicy(bytes: Buffer): Policy {
  if (bytes.length > maxBytes) throw new Error("Assistant policy too large");
  const input = JSON.parse(bytes.toString("utf8"));
  if (input?.schemaVersion !== 1 || !validText(input.common) ||
    !input.prompts || typeof input.prompts !== "object" || Array.isArray(input.prompts) ||
    !Object.hasOwn(input.prompts, "card-editor") || !Object.hasOwn(input.prompts, "card-search") ||
    Object.entries(input.prompts).some(([key, value]) => !/^[a-z][a-z0-9-]{0,63}$/.test(key) || !validText(value))) {
    throw new Error("Invalid assistant policy");
  }
  return {
    revision: createHash("sha256").update(bytes).digest("hex"),
    common: input.common,
    prompts: input.prompts,
  };
}

export function createAssistantPolicyReader(directory: string, now = Date.now) {
  let active: Policy | undefined;
  let pending: Promise<void> | undefined;
  let nextCheck = 0;
  return async (scenario: string) => {
    if (!pending && now() >= nextCheck) {
      pending = (async () => {
        try {
          const file = await open(join(directory, "active.json"), "r");
          try {
            const bytes = Buffer.alloc(maxBytes + 1);
            const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
            active = parseAssistantPolicy(bytes.subarray(0, bytesRead));
          } finally {
            await file.close();
          }
        } catch {
          // Keep the previous validated snapshot. Cold starts use release resources.
        }
      })().finally(() => {
        nextCheck = now() + refreshMs;
        pending = undefined;
      });
    }
    await pending;
    if (!active || !Object.hasOwn(active.prompts, scenario)) return undefined;
    return { revision: active.revision, instructions: active.common + "\n\n" + active.prompts[scenario] };
  };
}

// Managed UI already mounts this operator-owned directory read-only.
export const readAssistantPolicy = createAssistantPolicyReader(
  process.env.ASSISTANT_POLICY_DIR?.trim() || "/diagnostics/assistant-policy",
);
