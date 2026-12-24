import { describe, expect, test } from "vitest";
import { runBulkTranslationPool } from "../lib/translation/bulkTranslationPool";

describe("bulk translation scheduling", () => {
  test.each([10, 20])(
    "never runs more than %i calls and drains all items",
    async (concurrency) => {
      let active = 0,
        peak = 0;
      const items = Array.from({ length: 47 }, (_, i) => i);
      const result = await runBulkTranslationPool({
        items,
        concurrency,
        maxFailures: 1,
        execute: async () => {
          active++;
          peak = Math.max(active, peak);
          await new Promise((resolve) => setTimeout(resolve, 3));
          active--;
        },
      });
      expect(peak).toBe(concurrency);
      expect(result.completed).toHaveLength(items.length);
      expect(result.failed).toEqual([]);
      expect(result.deferred).toEqual([]);
    },
  );
  test("stop prevents new calls and drains work already in progress", async () => {
    const controller = new AbortController();
    const items = Array.from({ length: 30 }, (_, i) => i);
    const result = await runBulkTranslationPool({
      items,
      concurrency: 10,
      maxFailures: 1,
      signal: controller.signal,
      execute: async (i) => {
        if (i === 0) {
          await Promise.resolve();
          controller.abort();
        }
        await new Promise((resolve) => setTimeout(resolve, 3));
      },
    });
    expect(result.completed).toHaveLength(10);
    expect(result.deferred).toHaveLength(20);
    expect(result.failed).toEqual([]);
  });
  test("provider failures stop starting new work while accounting for inflight calls", async () => {
    const result = await runBulkTranslationPool({
      items: Array.from({ length: 30 }, (_, i) => i),
      concurrency: 10,
      maxFailures: 1,
      execute: async (i) => {
        await Promise.resolve();
        if (i === 0) throw new Error("provider");
      },
    });
    expect(result.failed).toEqual([0]);
    expect(result.completed).toHaveLength(9);
    expect(result.deferred).toHaveLength(20);
  });
  test("rejects invalid limits before starting any work", async () => {
    for (const concurrency of [0, 21, 10.5]) {
      await expect(
        runBulkTranslationPool({
          items: [1],
          concurrency,
          maxFailures: 1,
          execute: async () => {
            throw new Error("started");
          },
        }),
      ).rejects.toThrow("bulk_translation_invalid_concurrency");
    }
  });
});
