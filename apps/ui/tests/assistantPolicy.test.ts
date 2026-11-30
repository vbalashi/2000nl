/** @vitest-environment node */
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createAssistantPolicyReader } from "@/lib/platform/assistantPolicy";

it("publishes and rolls back all scenarios in the same running reader", async () => {
  const directory = await mkdtemp(join(tmpdir(), "assistant-policy-"));
  try {
    const candidate = join(directory, "candidate.json");
    const publish = (action: string, input: string) => execFileSync(
      process.execPath, ["scripts/assistant-policy.mts", directory, action, input], { encoding: "utf8" },
    ).trim();
    const write = (common: string) => writeFile(candidate, JSON.stringify({
      schemaVersion: 1, common,
      prompts: { "card-editor": "Edit", "card-search": "Find", "card-clarification": "Explain" },
    }));
    let now = 0;
    const read = createAssistantPolicyReader(directory, () => now);
    expect(await read("card-editor")).toBeUndefined();
    await write("Version A");
    const first = publish("publish", candidate);
    now += 5000;
    expect(await read("card-editor")).toEqual({ revision: first, instructions: "Version A\n\nEdit" });
    expect(await read("card-clarification")).toEqual({ revision: first, instructions: "Version A\n\nExplain" });
    await write("Version B");
    const second = publish("publish", candidate);
    now += 5000;
    expect(await read("card-search")).toEqual({ revision: second, instructions: "Version B\n\nFind" });
    await writeFile(candidate, '{"schemaVersion":2}');
    expect(() => publish("publish", candidate)).toThrow();
    await writeFile(join(directory, "active.json"), "corrupt");
    now += 5000;
    expect((await read("card-editor"))?.revision).toBe(second);
    expect(publish("rollback", first)).toBe(first);
    now += 5000;
    expect((await read("card-search"))?.revision).toBe(first);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
