import { describe, expect, test, vi } from "vitest";
import { runBulkTranslationWorker } from "../lib/translation/bulkTranslationWorker";

describe("bulk translation worker", () => {
  test("drains claims and pauses after repeated failures", async () => {
    let id = 0;
    const pause = vi.fn(async () => true),
      execute = vi.fn(async () => {
        await Promise.resolve();
        return "failed" as const;
      });
    const result = await runBulkTranslationWorker({
      concurrency: 10,
      signal: new AbortController().signal,
      claim: async () => id++,
      status: async () => "running",
      idle: async () => "running",
      guard: async () => true,
      execute,
      pause,
      wait: async () => {},
    });
    expect(result).toBe("error");
    expect(pause).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(execute.mock.calls.length).toBeLessThanOrEqual(12);
  });
  test("honors an external pause and never calls provider without a claim", async () => {
    const execute = vi.fn(async () => "ready" as const),
      pause = vi.fn(async () => true);
    const result = await runBulkTranslationWorker({
      concurrency: 10,
      signal: new AbortController().signal,
      claim: async () => null,
      status: async () => "paused",
      idle: async () => "paused",
      guard: async () => true,
      execute,
      pause,
      wait: async () => {},
    });
    expect(result).toBe("paused");
    expect(execute).not.toHaveBeenCalled();
    expect(pause).toHaveBeenCalledTimes(1);
  });
  test("an unconfirmed pause is an error", async () => {
    const c = new AbortController();
    c.abort();
    expect(
      await runBulkTranslationWorker({
        concurrency: 10,
        signal: c.signal,
        claim: async () => null,
        status: async () => "paused",
        idle: async () => "paused",
        guard: async () => true,
        execute: async () => "ready",
        pause: async () => false,
        wait: async () => {},
      }),
    ).toBe("error");
  });
  test("unhealthy foreground or application stops before any claim", async () => {
    const claim = vi.fn(async () => null),
      guard = vi.fn(async () => false),
      pause = vi.fn(async () => true);
    const result = await runBulkTranslationWorker({
      concurrency: 20,
      signal: new AbortController().signal,
      claim,
      guard,
      status: async () => "running",
      idle: async () => "running",
      execute: async () => "ready",
      pause,
      wait: async () => {},
    });
    expect(result).toBe("error");
    expect(claim).not.toHaveBeenCalled();
    expect(guard).toHaveBeenCalledTimes(1);
    expect(pause).toHaveBeenCalledTimes(1);
  });
  test("an operator pause is distinguished from a health failure", async () => {
    const result = await runBulkTranslationWorker({
      concurrency: 10,
      signal: new AbortController().signal,
      claim: async () => null,
      guard: async () => false,
      status: async () => "paused",
      idle: async () => "paused",
      execute: async () => "ready",
      pause: async () => true,
      wait: async () => {},
    });
    expect(result).toBe("paused");
  });
  test("a drained chunk pauses itself before exiting", async () => {
    const pause = vi.fn(async () => true);
    const result = await runBulkTranslationWorker({
      concurrency: 10,
      signal: new AbortController().signal,
      claim: async () => null,
      guard: async () => true,
      status: async () => "running",
      idle: async () => "drained",
      execute: async () => "ready",
      pause,
      wait: async () => {},
    });
    expect(result).toBe("paused");
    expect(pause).toHaveBeenCalledTimes(1);
  });
});
