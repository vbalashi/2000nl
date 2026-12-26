import type { DictionaryTranslationJob } from "./dictionaryTranslationJobWorker";

const IDLE_POLL_MS = 250;
const FAILURE_BACKOFF_MS = 5_000;

/** One claim at a time per process. Only PostgreSQL decides which jobs may run. */
export async function runDictionaryTranslationDispatcher(input: {
  concurrency: number;
  signal: AbortSignal;
  claim: () => Promise<DictionaryTranslationJob | undefined>;
  execute: (job: DictionaryTranslationJob) => Promise<unknown>;
  recordHealth: () => Promise<void>;
  onError: () => void;
}) {
  const running = new Set<Promise<void>>();
  const waiting = new Set<() => void>();
  let refill: (() => void) | undefined;

  function wait(ms: number | undefined, wakeOnCompletion = false) {
    return new Promise<void>((resolve) => {
      if (input.signal.aborted) return resolve();
      const wake = () => {
        if (timer !== undefined) clearTimeout(timer);
        if (refill === wake) refill = undefined;
        waiting.delete(wake);
        resolve();
      };
      const timer = ms === undefined ? undefined : setTimeout(wake, ms);
      if (wakeOnCompletion) refill = wake;
      waiting.add(wake);
    });
  }
  const stop = () => {
    for (const wake of waiting) wake();
  };
  input.signal.addEventListener("abort", stop);

  async function run(job: DictionaryTranslationJob) {
    try {
      await input.execute(job);
    } catch {
      input.onError();
      // An unconfirmed execution cools down only its own slot.
      await wait(FAILURE_BACKOFF_MS);
    }
  }

  while (!input.signal.aborted) {
    if (running.size >= input.concurrency) {
      await wait(undefined, true);
      continue;
    }
    const occupied = running.size;
    try {
      const job = await input.claim();
      if (job) {
        // Drain even a lease returned during shutdown or a failed health write.
        const task = run(job).finally(() => {
          running.delete(task);
          refill?.();
        });
        running.add(task);
      }
      await input.recordHealth();
      // A completion during the RPC may have made another job eligible.
      if (!job && running.size === occupied) await wait(IDLE_POLL_MS, true);
    } catch {
      input.onError();
      await wait(FAILURE_BACKOFF_MS);
    }
  }
  input.signal.removeEventListener("abort", stop);
  await Promise.all(running);
}
