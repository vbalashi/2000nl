// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { runDictionaryTranslationDispatcher } from "@/lib/translation/dictionaryTranslationDispatcher";
import type { DictionaryTranslationJob } from "@/lib/translation/dictionaryTranslationJobWorker";

function job(id: number): DictionaryTranslationJob {
  return {
    id: String(id), word_entry_id: "entry-" + id, target_lang: "ru", provider: "openai",
    source_fingerprint: "source", source_content_revision: "content", source_row_revision: "row",
    translation_policy_version: "policy", provider_revision: "provider", lease_token: "lease-" + id,
    attempt: 1, created_at: new Date().toISOString(), available_at: new Date().toISOString(),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
function setup(concurrency = 10) {
  const shutdown = new AbortController();
  const queue: DictionaryTranslationJob[] = [];
  const claim = vi.fn(async () => queue.shift());
  const execute = vi.fn(async (_job: DictionaryTranslationJob) => {});
  const recordHealth = vi.fn(async () => {});
  const onError = vi.fn();
  const start = () => runDictionaryTranslationDispatcher({
    concurrency, signal: shutdown.signal, claim, execute, recordHealth, onError,
  });
  return { start, queue, claim, execute, recordHealth, onError, stop: () => shutdown.abort() };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("shared translation worker claims", () => {
  test("one idle poll per 250 ms, recording health only after successful RPCs", async () => {
    const w = setup();
    const done = w.start();
    await advance(9_999);
    expect(w.claim).toHaveBeenCalledTimes(40);
    expect(w.recordHealth).toHaveBeenCalledTimes(40);
    w.queue.push(job(1));
    expect(w.execute).not.toHaveBeenCalled();
    await advance(1);
    expect(w.execute).toHaveBeenCalledTimes(1);
    w.stop();
    await done;
    expect(vi.getTimerCount()).toBe(0);
  });

  test("fills ten slots without polling while full, refills immediately and drains", async () => {
    const w = setup();
    const gates = Array.from({ length: 13 }, () => deferred<void>());
    w.queue.push(...gates.map((_, i) => job(i)));
    w.execute.mockImplementation((item) => gates[Number(item.id)].promise);
    const done = w.start();
    await advance();
    expect(w.execute.mock.calls.map(([item]) => item.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => String(i)),
    );
    await advance(1_000);
    expect(w.claim).toHaveBeenCalledTimes(10);
    gates[2].resolve();
    gates[4].resolve();
    await advance();
    expect(w.execute).toHaveBeenCalledTimes(12);
    expect(w.claim).toHaveBeenCalledTimes(12);
    w.stop();
    const stopped = vi.fn();
    void done.then(stopped);
    await advance();
    expect(stopped).not.toHaveBeenCalled();
    gates.forEach((g) => g.resolve());
    await done;
    expect(w.claim).toHaveBeenCalledTimes(12);
    expect(w.queue).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a completion wakes an idle poll even before all slots are occupied", async () => {
    const w = setup();
    const gate = deferred<void>();
    w.execute.mockImplementationOnce(() => gate.promise);
    w.queue.push(job(1));
    const done = w.start();
    await advance(10);
    expect(w.claim).toHaveBeenCalledTimes(2);
    w.queue.push(job(2));
    gate.resolve();
    await advance();
    expect(w.execute).toHaveBeenCalledTimes(2);
    w.stop();
    await done;
    expect(vi.getTimerCount()).toBe(0);
  });

  test("claims never overlap and a lease returned during stop is still executed", async () => {
    const w = setup();
    const pending = deferred<DictionaryTranslationJob>();
    w.claim.mockImplementationOnce(() => pending.promise);
    const done = w.start();
    await advance(2_000);
    expect(w.claim).toHaveBeenCalledTimes(1);
    expect(w.recordHealth).not.toHaveBeenCalled();
    w.stop();
    const item = job(1);
    pending.resolve(item);
    await done;
    expect(w.execute).toHaveBeenCalledWith(item);
    expect(w.recordHealth).toHaveBeenCalledTimes(1);
    expect(w.claim).toHaveBeenCalledTimes(1);
  });

  test("does not lose a completion during an empty claim", async () => {
    const w = setup();
    const gate = deferred<void>();
    const pending = deferred<undefined>();
    w.execute.mockImplementationOnce(() => gate.promise);
    w.claim.mockResolvedValueOnce(job(1)).mockImplementationOnce(() => pending.promise);
    const done = w.start();
    await advance();
    gate.resolve();
    await advance();
    w.queue.push(job(2));
    pending.resolve(undefined);
    await advance();
    expect(w.execute).toHaveBeenCalledTimes(2);
    w.stop();
    await done;
  });

  test("backs off a failed claim without refreshing health or waiting on shutdown", async () => {
    const w = setup();
    w.claim.mockRejectedValue(new Error("RPC failed"));
    const done = w.start();
    await advance(4_999);
    expect(w.claim).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(w.onError).toHaveBeenCalledTimes(2);
    expect(w.recordHealth).not.toHaveBeenCalled();
    w.stop();
    await done;
    expect(vi.getTimerCount()).toBe(0);
  });

  test("still runs a claimed job when writing worker health fails", async () => {
    const w = setup();
    w.queue.push(job(1));
    w.recordHealth.mockRejectedValueOnce(new Error("write failed"));
    const done = w.start();
    await advance(4_999);
    expect(w.execute).toHaveBeenCalledTimes(1);
    expect(w.onError).toHaveBeenCalledTimes(1);
    expect(w.claim).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(w.claim).toHaveBeenCalledTimes(2);
    w.stop();
    await done;
  });

  test("an execution failure only backs off its own slot and drains on stop", async () => {
    const w = setup(2);
    const gate = deferred<void>();
    w.queue.push(job(1), job(2), job(3));
    w.execute.mockRejectedValueOnce(new Error("unconfirmed completion"))
      .mockImplementationOnce(() => gate.promise);
    const done = w.start();
    await advance(1_000);
    expect(w.onError).toHaveBeenCalledTimes(1);
    expect(w.execute).toHaveBeenCalledTimes(2);
    gate.resolve();
    await advance();
    expect(w.execute).toHaveBeenCalledTimes(3);
    w.stop();
    await done;
    expect(vi.getTimerCount()).toBe(0);
  });
});
