// @vitest-environment node
import { describe, expect, test } from "vitest";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { build } from "esbuild";

describe("bulk run control", () => {
  test("requires an explicit operator switch and validates confirmation", async () => {
    const bundle = path.resolve(
      ".next/dictionary-bulk-control-process-test.cjs",
    );
    await build({
      entryPoints: [path.resolve("scripts/dictionary-bulk-control.ts")],
      outfile: bundle,
      bundle: true,
      platform: "node",
      target: "node22",
      format: "cjs",
    });
    const calls: string[] = [];
    const server = createServer(async (req, res) => {
      for await (const _ of req) {
      }
      calls.push(req.url ?? "");
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify(
          req.url?.endsWith("dictionary_bulk_counts_v1")
            ? { state: "paused", queued: 1 }
            : true,
        ),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const a = server.address();
    if (!a || typeof a === "string") throw Error("server");
    const run = async (enabled: string, args: string[]) =>
      new Promise<number | null>((resolve) => {
        const c = spawn(process.execPath, [bundle, ...args], {
          env: {
            NODE_ENV: "test",
            DICTIONARY_BULK_CONTROL_ENABLED: enabled,
            SUPABASE_URL: `http://127.0.0.1:${a.port}`,
            SUPABASE_SECRET_KEY: "synthetic-secret",
          },
          stdio: "ignore",
        });
        c.on("close", resolve);
      });
    try {
      const id = randomUUID();
      expect(await run("false", ["state", id, "running"])).toBe(1);
      expect(calls).toHaveLength(0);
      expect(await run("true", ["state", id, "bad"])).toBe(1);
      expect(calls).toHaveLength(0);
      expect(await run("true", ["status", id])).toBe(0);
      expect(calls).toHaveLength(1);
      expect(await run("true", ["state", id, "paused"])).toBe(0);
      expect(calls).toHaveLength(2);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  }, 20000);
});
