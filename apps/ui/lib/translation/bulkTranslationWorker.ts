/** A bulk worker delegates all claims and publication to the fenced queue. */
export type BulkJobResult = "ready" | "failed" | "lease_lost" | "continued";
export type BulkWorkerOutcome = "stopped" | "paused" | "error";

export async function runBulkTranslationWorker<T>(input: {
  concurrency: number;
  signal: AbortSignal;
  claim: () => Promise<T | null>;
  status: () => Promise<string | null>;
  idle: () => Promise<"running" | "paused" | "drained">;
  guard: () => Promise<boolean>;
  execute: (job: T) => Promise<BulkJobResult>;
  pause: () => Promise<boolean>;
  wait: (ms: number) => Promise<void>;
  onResult?: (result: BulkJobResult) => void;
}): Promise<BulkWorkerOutcome> {
  if (
    !Number.isInteger(input.concurrency) ||
    input.concurrency < 10 ||
    input.concurrency > 20
  )
    throw new Error("bulk_translation_invalid_concurrency");
  let stopped = input.signal.aborted;
  let reason: BulkWorkerOutcome = "stopped";
  let pausePromise: Promise<boolean> | undefined;
  let failures = 0;
  let checkedAt = 0;
  let lastHealthy = false;
  let guardFlight: Promise<boolean> | undefined;
  let idleFlight: Promise<"running" | "paused" | "drained"> | undefined;
  const requestStop = (why: BulkWorkerOutcome) => {
    stopped = true;
    if (why === "error") reason = why;
    else if (reason !== "error") reason = why;
    // Queue pause is shared across processes and prevents additional claims.
    pausePromise ??= Promise.resolve()
      .then(input.pause)
      .catch(() => false);
  };
  const onAbort = () => requestStop("stopped");
  input.signal.addEventListener("abort", onAbort, { once: true });
  if (input.signal.aborted) requestStop("stopped");
  const healthy = async () => {
    if (!guardFlight && (checkedAt === 0 || Date.now() - checkedAt >= 5000)) {
      guardFlight = input
        .guard()
        .catch(() => false)
        .then((value) => {
          lastHealthy = value;
          return value;
        });
      checkedAt = Date.now();
      void guardFlight.finally(() => {
        guardFlight = undefined;
      });
    }
    return guardFlight ? await guardFlight : lastHealthy;
  };
  const slot = async () => {
    while (!stopped) {
      try {
        if (!(await healthy())) {
          requestStop((await input.status()) === "paused" ? "paused" : "error");
          break;
        }
        if (stopped) break;
        const job = await input.claim();
        if (!job) {
          idleFlight ??= input.idle().finally(() => {
            idleFlight = undefined;
          });
          const state = await idleFlight;
          if (state !== "running") {
            requestStop("paused");
            break;
          }
          await input.wait(1000);
          continue;
        }
        // A claim that wins just as stopping begins is still drained and fenced.
        const result = await input.execute(job);
        input.onResult?.(result);
        if (result === "failed" || result === "lease_lost") {
          failures++;
          if (failures >= 3) requestStop("error");
        }
      } catch {
        requestStop("error");
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: input.concurrency }, slot));
    if (pausePromise && !(await pausePromise)) reason = "error";
    return reason;
  } finally {
    input.signal.removeEventListener("abort", onAbort);
  }
}
