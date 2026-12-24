// @vitest-environment node
import { describe, expect, test } from "vitest";
import {
  mkdtemp,
  readFile,
  rm,
  writeFile,
  symlink,
  chmod,
  realpath,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  readBulkCheckpoint,
  writeBulkCheckpoint,
} from "../lib/translation/bulkTranslationCheckpoint";
describe("bulk checkpoints", () => {
  test("binds progress to the run and exact manifest and prevents regression", async () => {
    const dir = await realpath(
      await mkdtemp(path.join(os.tmpdir(), "bulk-check-")),
    );
    const file = path.join(dir, "state");
    const binding = {
      run: "run",
      manifest: "hash",
      total: 1200,
      chunkSize: 500,
    };
    try {
      expect(await readBulkCheckpoint(file, binding)).toBe(0);
      await writeBulkCheckpoint(file, binding, 500);
      expect(await readBulkCheckpoint(file, binding)).toBe(500);
      await expect(
        readBulkCheckpoint(file, { ...binding, manifest: "different" }),
      ).rejects.toThrow();
      await expect(writeBulkCheckpoint(file, binding, 0)).rejects.toThrow();
      expect(JSON.parse(await readFile(file, "utf8")).offset).toBe(500);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  test("rejects symlinks and non-private checkpoints", async () => {
    const dir = await realpath(
      await mkdtemp(path.join(os.tmpdir(), "bulk-check-")),
    );
    const file = path.join(dir, "state");
    const binding = {
      run: "run",
      manifest: "hash",
      total: 500,
      chunkSize: 500,
    };
    try {
      await writeFile(path.join(dir, "target"), "{}");
      await symlink(path.join(dir, "target"), file);
      await expect(readBulkCheckpoint(file, binding)).rejects.toThrow();
      await rm(file);
      await writeFile(file, "{}");
      await chmod(file, 0o644);
      await expect(readBulkCheckpoint(file, binding)).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
