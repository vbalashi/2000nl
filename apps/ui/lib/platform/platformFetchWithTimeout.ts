import { maintenanceHintEvent } from "../maintenance/status";
import {
  observeTrainingRequest,
  linkTrainingRequest,
  currentDisplayedLoadId,
} from "../diagnostics/client";
export const DEFAULT_PLATFORM_FETCH_TIMEOUT_MS = 12_000;

export function forwardAbortSignal(
  source: AbortSignal | null | undefined,
  target: AbortController,
) {
  if (!source) return () => undefined;
  const abort = () => target.abort(source.reason);
  if (source.aborted) {
    abort();
    return () => undefined;
  }
  source.addEventListener("abort", abort, { once: true });
  return () => source.removeEventListener("abort", abort);
}

export async function platformFetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = DEFAULT_PLATFORM_FETCH_TIMEOUT_MS,
) {
  const controller = new AbortController();
  const detach = forwardAbortSignal(init.signal, controller);
  let timedOut = false;
  const timeout = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await platformFetchWithDeadline(input, { ...init, signal: controller.signal }, init.signal ?? null);
  } catch (error) {
    if (timedOut) throw new Error("platform_request_timeout");
    throw error;
  } finally {
    globalThis.clearTimeout(timeout);
    detach();
  }
}

/** The caller owns this signal through the response body read. */
export async function platformFetchWithDeadline(
  input: RequestInfo | URL,
  init: RequestInit & { signal: AbortSignal },
  cancellationSignal: AbortSignal | null = init.signal,
) {
  const startedAt = performance.now();
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  const monitored = typeof window !== "undefined" && url.startsWith("/api/");
  const headers = monitored ? new Headers(init.headers) : undefined;
  const requestId = monitored ? diagnosticRequestId() : undefined;
  if (requestId) headers!.set("x-request-id", requestId);
  const displayId = monitored ? currentDisplayedLoadId() : undefined;
  if (displayId) headers!.set("x-training-display-id", displayId);
  const transitionId = headers?.get("x-training-transition-id") ?? undefined;
  try {
    if (requestId) {
      linkTrainingRequest(transitionId, requestId);
      linkTrainingRequest(displayId, requestId);
    }
  } catch {
    /* Non-critical diagnostics. */
  }
  const report = (
    result: "ready" | "failed" | "cancelled",
    status?: number,
  ) => {
    try {
      if (requestId)
        observeTrainingRequest({
          requestId,
          transitionId,
          displayId,
          result,
          status,
          durationMs: performance.now() - startedAt,
        });
    } catch {
      /* Non-critical diagnostics. */
    }
  };
  try {
    const response = await fetch(input, {
      ...init,
      ...(headers ? { headers } : {}),
    });
    if (monitored && response.status === 503 && response.headers.get("x-app-maintenance") === "active") {
      window.dispatchEvent(new Event(maintenanceHintEvent));
    }
    report(response.ok ? "ready" : "failed", response.status);
    return response;
  } catch (error) {
    report(cancellationSignal?.aborted ? "cancelled" : "failed");
    throw error;
  }
}

function diagnosticRequestId() {
  try {
    return crypto.randomUUID();
  } catch {
    return undefined;
  }
}

/** Bound the whole operation, including auth and body reads, even when a
 * suspended dependency does not settle after its AbortSignal is cancelled. */
export async function withPlatformRequestTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
  timeoutMs = DEFAULT_PLATFORM_FETCH_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const detach = forwardAbortSignal(signal, controller);
  let timedOut = false;
  let abort: (() => void) | undefined;
  const timeout = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await new Promise<T>((resolve, reject) => {
      abort = () => reject(timedOut
        ? new Error("platform_request_timeout")
        : new DOMException("Aborted", "AbortError"));
      if (controller.signal.aborted) { abort(); return; }
      controller.signal.addEventListener("abort", abort, { once: true });
      try {
        operation(controller.signal).then(resolve, reject);
      } catch (error) {
        reject(error);
      }
    });
  } finally {
    globalThis.clearTimeout(timeout);
    if (abort) controller.signal.removeEventListener("abort", abort);
    detach();
  }
}
