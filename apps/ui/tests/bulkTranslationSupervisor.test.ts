import { describe, expect, test, vi } from "vitest";
import { superviseBulkTranslation } from "../lib/translation/bulkTranslationSupervisor";
describe("bulk chunk supervision", () => {
  test("advances the durable offset only after each chunk drains", async () => {
    const events: string[] = [];
    const result = await superviseBulkTranslation({
      total: 1100,
      start: 0,
      chunkSize: 500,
      signal: new AbortController().signal,
      register: async (s, n) => {
        events.push(`register:${s}:${n}`);
      },
      activate: async () => {
        events.push("activate");
      },
      work: async () => {
        events.push("work");
      },
      confirmDrained: async () => true,
      checkpoint: async (n) => {
        events.push(`checkpoint:${n}`);
      },
    });
    expect(result).toBe(1100);
    expect(events).toEqual([
      "register:0:500",
      "activate",
      "work",
      "checkpoint:500",
      "register:500:500",
      "activate",
      "work",
      "checkpoint:1000",
      "register:1000:100",
      "activate",
      "work",
      "checkpoint:1100",
    ]);
  });
  test("a failed or interrupted chunk never advances its checkpoint", async () => {
    const checkpoint = vi.fn(async () => {});
    const ctrl = new AbortController();
    await expect(
      superviseBulkTranslation({
        total: 5,
        start: 0,
        chunkSize: 5,
        signal: ctrl.signal,
        register: async () => {},
        activate: async () => {},
        work: async () => {
          ctrl.abort();
        },
        confirmDrained: async () => true,
        checkpoint,
      }),
    ).rejects.toThrow();
    expect(checkpoint).not.toHaveBeenCalled();
  });
  test("refuses to progress while the queue has outstanding or failed work", async () => {
    const checkpoint = vi.fn(async () => {});
    await expect(
      superviseBulkTranslation({
        total: 5,
        start: 0,
        chunkSize: 5,
        signal: new AbortController().signal,
        register: async () => {},
        activate: async () => {},
        work: async () => {},
        confirmDrained: async () => false,
        checkpoint,
      }),
    ).rejects.toThrow();
    expect(checkpoint).not.toHaveBeenCalled();
  });
});
