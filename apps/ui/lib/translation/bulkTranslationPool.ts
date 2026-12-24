/**
 * Bounded scheduling only. This module does not claim jobs, call a provider,
 * or publish translations. The caller must provide durable job fencing.
 */
export type BulkPoolResult<T> = {
  completed: T[];
  failed: T[];
  deferred: T[];
};

export async function runBulkTranslationPool<T>(input: {
  items: readonly T[];
  concurrency: number;
  execute: (item: T) => Promise<void>;
  signal?: AbortSignal;
  maxFailures: number;
}): Promise<BulkPoolResult<T>> {
  if (
    !Number.isInteger(input.concurrency) ||
    input.concurrency < 1 ||
    input.concurrency > 20
  )
    throw new Error("bulk_translation_invalid_concurrency");
  if (!Number.isInteger(input.maxFailures) || input.maxFailures < 1)
    throw new Error("bulk_translation_invalid_failure_limit");
  let cursor = 0;
  const completed: T[] = [];
  const failed: T[] = [];
  async function slot() {
    while (
      cursor < input.items.length &&
      !input.signal?.aborted &&
      failed.length < input.maxFailures
    ) {
      const item = input.items[cursor++];
      try {
        await input.execute(item);
        completed.push(item);
      } catch {
        failed.push(item);
      }
    }
  }
  await Promise.all(
    Array.from(
      { length: Math.min(input.concurrency, input.items.length) },
      slot,
    ),
  );
  return { completed, failed, deferred: input.items.slice(cursor) };
}
