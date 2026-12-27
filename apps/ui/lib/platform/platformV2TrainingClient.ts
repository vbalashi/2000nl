import {
  forwardAbortSignal,
  withPlatformRequestTimeout,
} from "./platformFetchWithTimeout";
import { requestPlatformV2Lookup } from "./platformV2LookupTransport";
import { onPlatformV2CardStateChanged } from "./platformV2CardStateChanges";
import { onDictionaryTranslationReady } from "../translation/dictionaryTranslationEvents";
import {
  clearPlatformV2TrainingMediaCache,
} from "./platformV2TrainingMediaClient";
import { PLATFORM_V2_PROGRESS_ACTION_LEASE_WINDOW_MS } from "./platformV2TrainingActionClient";
import {
  recordTrainingTransitionTiming,
  recordTrainingTransitionResponse,
} from "../training/trainingTransitionTiming";
import type { CardTypeId } from "../../../../packages/shared/types/platform";
import type {
  PlatformHeadwordGroupV2,
  PlatformLookupV2Response,
  PlatformSenseCardEntryV2,
} from "../../../../packages/shared/types/platformV2";

export {
  preloadPlatformV2Audio,
  requestPlatformV2Translation,
  resolvePlatformV2Audio,
  clearPlatformV2TrainingMediaCache,
} from "./platformV2TrainingMediaClient";

export {
  buildPlatformV2TrainingActionRequest,
  isPlatformV2TrainingActionCapability,
  performPlatformV2TrainingAction,
} from "./platformV2TrainingActionClient";
export type { PlatformV2TrainingActionCapability } from "./platformV2TrainingActionClient";

export {
  fetchPlatformV2IdiomExerciseCandidates,
  startPlatformV2IdiomTrainingSession,
  fetchPlatformV2IdiomTrainingSessionSnapshot,
  fetchNextPlatformV2IdiomTrainingSessionExercise,
  markPlatformV2IdiomTrainingSessionMemberUnavailable,
  performPlatformV2IdiomExerciseAction,
} from "./platformV2IdiomExerciseClient";

export type PlatformV2TrainingEntryResult = {
  state: "ready";
  group: PlatformHeadwordGroupV2;
  entry: PlatformSenseCardEntryV2;
};

type PlatformV2TrainingEntrySelection = Omit<
  PlatformV2TrainingEntryResult,
  "state"
>;

export type PlatformV2TrainingLookupResult =
  | PlatformV2TrainingEntryResult
  | { state: "lookup-http-error"; status: number }
  | { state: "projection-missing" }
  | { state: "contract-mismatch" }
  | { state: "entry-not-found" };

export type PlatformV2TrainingLookupInput = {
  entryId: string;
  cacheOwnerId?: string;
  cardTypeId: CardTypeId;
  contentLanguageCode: string;
  translationTargetLanguageCode: string | null;
  transitionId?: string;
  signal?: AbortSignal;
};

export type PlatformV2TrainingPrefetchInput =
  PlatformV2TrainingLookupInput & {
    // This partitions browser memory only; server authentication remains authoritative.
    cacheOwnerId: string;
    bypassCache?: boolean;
  };

type PrefetchedLookup = {
  entryId: string;
  cacheOwnerId: string;
  promise: Promise<PlatformV2TrainingLookupResult>;
  result: PlatformV2TrainingLookupResult | null;
  readyAt: number | null;
  expiresAt: number;
  controller: AbortController;
  consumed: boolean;
  transitionId?: string;
  terminalOutcomeRecorded: boolean;
};

const PREFETCH_TTL_MS = 30_000;
// Upper bound on how old a prepared card may be when a progress action extends
// its lease; older preparations are refetched instead of reused.
export const PREPARED_CARD_MAX_REUSE_AGE_MS = 5 * 60_000;
const MAX_PREFETCHED_LOOKUPS = 24;
const prefetchedLookups = new Map<string, PrefetchedLookup>();

onDictionaryTranslationReady(({ entryId }) => {
  for (const [key, record] of prefetchedLookups) {
    if (entryId && record.entryId !== entryId) continue;
    // An already consumed read may finish for its caller, but cannot remain a
    // reusable snapshot after a newer translation has been published.
    prefetchedLookups.delete(key);
  }
});

onPlatformV2CardStateChanged((entryId) => {
  // Invalidate every direction/language projection of the changed meaning.
  // Browser owners partition reads; invalidation carries no private card state.
  for (const [key, record] of prefetchedLookups) {
    if (entryId && record.entryId !== entryId) continue;
    prefetchedLookups.delete(key);
    recordTerminalPrefetchOutcome(record, "cancelled");
    record.controller.abort();
  }
});

export async function fetchPlatformV2TrainingEntry(
  input: PlatformV2TrainingLookupInput,
): Promise<PlatformV2TrainingLookupResult> {
  const startedAt = performance.now();
  const result = await withPlatformRequestTimeout(async signal => {
    const read = (expectedUserId?: string) => requestPlatformV2Lookup({
      signal,
      expectedUserId,
      transitionId: input.transitionId,
      body: {
        entryId: input.entryId,
        cardTypeId: input.cardTypeId,
        contentLanguageCode: input.contentLanguageCode,
        translationTargetLanguageCode: input.translationTargetLanguageCode,
        intent: "training-review",
        supportsTrainingPresentation: true,
      },
    });
    // Only the exact training lookup is read-only. Keep both attempts under
    // one deadline and renew authentication against the same lesson owner.
    const first = await read().catch(error => {
      if (!(error instanceof TypeError)) throw error;
      return null;
    });
    if (first) {
      if (first.state !== "http-error" || first.response.headers.get("x-app-maintenance") === "active") return first;
      if (first.status === 500) {
        // Older servers did not distinguish a gateway failure from a failed RPC.
        const payload = await first.response.clone().json().catch(() => null);
        if (payload?.error !== "exact_group_lookup_failed") return first;
      } else if (![502, 503, 504].includes(first.status)) return first;
    }
    await new Promise(resolve => setTimeout(resolve, 75));
    signal.throwIfAborted();
    return read(input.cacheOwnerId);
  }, input.signal);
  if (input.transitionId) {
    recordTrainingTransitionResponse(
      input.transitionId,
      "next-card.lookup",
      startedAt,
      result.response,
      result.state === "ready"
        ? "ready"
        : result.state === "http-error"
          ? `http-${result.status}`
          : "contract-mismatch",
    );
  }
  if (result.state === "http-error") {
    if (
      result.status === 409 &&
      (await responseReportsPresentationIdentityIncomplete(result.response))
    ) {
      return { state: "projection-missing" };
    }
    return { state: "lookup-http-error", status: result.status };
  }
  if (result.state === "contract-mismatch") {
    return { state: "contract-mismatch" };
  }

  const selected = selectPlatformV2TrainingEntry(
    result.payload,
    input.entryId,
  );
  return selected
    ? { state: "ready", ...selected }
    : { state: "entry-not-found" };
}

async function responseReportsPresentationIdentityIncomplete(
  response: Response,
): Promise<boolean> {
  const payload = await response
    .clone()
    .json()
    .catch(() => null);
  return (
    Boolean(payload) &&
    typeof payload === "object" &&
    !Array.isArray(payload) &&
    (payload as Record<string, unknown>).error ===
      "presentation_identity_incomplete"
  );
}

export function prefetchPlatformV2TrainingEntry(
  input: PlatformV2TrainingPrefetchInput,
): Promise<PlatformV2TrainingLookupResult> {
  return prefetchPlatformV2TrainingEntryWithLease(input, "ordinary");
}

export function ensurePlatformV2TrainingEntryValidThroughProgressAction(
  input: PlatformV2TrainingPrefetchInput,
): Promise<PlatformV2TrainingLookupResult> {
  return prefetchPlatformV2TrainingEntryWithLease(input, "progress-action");
}

function prefetchPlatformV2TrainingEntryWithLease(
  input: PlatformV2TrainingPrefetchInput,
  leasePolicy: "ordinary" | "progress-action",
): Promise<PlatformV2TrainingLookupResult> {
  const key = trainingLookupKey(input);
  let existing = input.bypassCache ? null : validPrefetch(key);
  if (
    existing &&
    leasePolicy === "progress-action" &&
    existing.expiresAt - Date.now() <=
      PLATFORM_V2_PROGRESS_ACTION_LEASE_WINDOW_MS
  ) {
    const now = Date.now();
    const reusable =
      existing.result === null
        ? true
        : existing.result.state === "ready" &&
          existing.readyAt !== null &&
          now - existing.readyAt <= PREPARED_CARD_MAX_REUSE_AGE_MS;
    if (reusable) {
      existing.expiresAt =
        now + Math.max(PREFETCH_TTL_MS, PLATFORM_V2_PROGRESS_ACTION_LEASE_WINDOW_MS);
      recordPrefetchOutcome(
        input.transitionId ?? existing.transitionId,
        "lease-extended",
      );
    } else {
      recordTerminalPrefetchOutcome(existing, "renewal-required");
      existing.controller.abort();
      prefetchedLookups.delete(key);
      existing = null;
    }
  }
  if (existing) {
    recordPrefetchOutcome(
      input.transitionId ?? existing.transitionId,
      leasePolicy === "progress-action"
        ? existing.result
          ? "action-window-reuse-ready"
          : "action-window-reuse-pending"
        : existing.result
          ? "reuse-ready"
          : "reuse-pending",
    );
    return existing.promise;
  }
  if (input.bypassCache) prefetchedLookups.delete(key);

  recordPrefetchOutcome(
    input.transitionId,
    leasePolicy === "progress-action" ? "renewal-started" : "miss",
  );

  const record: PrefetchedLookup = {
    entryId: input.entryId,
    cacheOwnerId: input.cacheOwnerId,
    promise: Promise.resolve({ state: "entry-not-found" }),
    result: null,
    readyAt: null,
    expiresAt: Date.now() + PREFETCH_TTL_MS,
    controller: new AbortController(),
    consumed: false,
    transitionId: input.transitionId,
    terminalOutcomeRecorded: false,
  };
  record.controller.signal.addEventListener(
    "abort",
    () => recordTerminalPrefetchOutcome(record, "cancelled"),
    { once: true },
  );
  const detachInputSignal = forwardAbortSignal(input.signal, record.controller);
  record.promise = fetchPlatformV2TrainingEntry({
    ...input,
    signal: record.controller.signal,
  }).then(
    (result) => {
      detachInputSignal();
      // A response that raced an accepted action cannot publish old state.
      if (record.controller.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      if (result.state === "ready") {
        record.result = result;
        record.readyAt = Date.now();
        if (leasePolicy === "progress-action") {
          recordPrefetchOutcome(input.transitionId, "renewal-ready");
        }
        if (record.consumed && prefetchedLookups.get(key) === record) {
          prefetchedLookups.delete(key);
        }
      } else if (prefetchedLookups.get(key) === record) {
        prefetchedLookups.delete(key);
      }
      return result;
    },
    (error) => {
      detachInputSignal();
      if (prefetchedLookups.get(key) === record) {
        prefetchedLookups.delete(key);
      }
      throw error;
    },
  );
  prefetchedLookups.set(key, record);
  trimPrefetchedLookups();
  return record.promise;
}

export function peekPrefetchedPlatformV2TrainingEntry(
  input: PlatformV2TrainingPrefetchInput,
): PlatformV2TrainingLookupResult | null {
  return validPrefetch(trainingLookupKey(input))?.result ?? null;
}

export function consumePrefetchedPlatformV2TrainingEntry(
  input: PlatformV2TrainingPrefetchInput,
): Promise<PlatformV2TrainingLookupResult> | null {
  const key = trainingLookupKey(input);
  const record = validPrefetch(key);
  if (!record) {
    recordPrefetchOutcome(input.transitionId, "accepted-miss");
    return null;
  }
  recordPrefetchOutcome(
    input.transitionId ?? record.transitionId,
    record.result ? "accepted-hit-ready" : "accepted-hit-pending",
  );
  record.consumed = true;
  if (record.result && prefetchedLookups.get(key) === record) {
    prefetchedLookups.delete(key);
  }
  return record.promise;
}

export function selectPlatformV2TrainingEntry(
  payload: PlatformLookupV2Response,
  entryId: string,
): PlatformV2TrainingEntrySelection | null {
  for (const group of payload.groups) {
    const entry = group.entries.find(
      (candidate): candidate is PlatformSenseCardEntryV2 =>
        candidate.kind === "sense-card" && candidate.entryId === entryId,
    );
    if (entry) return { group, entry };
  }
  return null;
}

export function clearPlatformV2TrainingClientCaches(cacheOwnerId?: string) {
  for (const [key, record] of prefetchedLookups) {
    if (cacheOwnerId && record.cacheOwnerId !== cacheOwnerId) continue;
    recordTerminalPrefetchOutcome(record, "cancelled");
    record.controller.abort();
    prefetchedLookups.delete(key);
  }
  clearPlatformV2TrainingMediaCache(cacheOwnerId);
}

function trainingLookupKey(input: PlatformV2TrainingPrefetchInput) {
  return [
    input.cacheOwnerId,
    input.entryId,
    input.cardTypeId,
    input.contentLanguageCode,
    input.translationTargetLanguageCode ?? "off",
  ].join(":");
}

function validPrefetch(key: string) {
  const record = prefetchedLookups.get(key);
  if (!record) return null;
  if (record.expiresAt <= Date.now()) {
    recordTerminalPrefetchOutcome(record, "expired");
    record.controller.abort();
    prefetchedLookups.delete(key);
    return null;
  }
  return record;
}

function trimPrefetchedLookups() {
  while (prefetchedLookups.size > MAX_PREFETCHED_LOOKUPS) {
    const oldestKey = prefetchedLookups.keys().next().value;
    if (typeof oldestKey !== "string") return;
    const record = prefetchedLookups.get(oldestKey);
    if (record) recordTerminalPrefetchOutcome(record, "evicted");
    record?.controller.abort();
    prefetchedLookups.delete(oldestKey);
  }
}

function recordTerminalPrefetchOutcome(
  record: PrefetchedLookup,
  outcome: "cancelled" | "expired" | "evicted" | "renewal-required",
) {
  if (record.terminalOutcomeRecorded) return;
  record.terminalOutcomeRecorded = true;
  recordPrefetchOutcome(record.transitionId, outcome);
}

function recordPrefetchOutcome(transitionId: string | undefined, outcome: string) {
  if (!transitionId) return;
  recordTrainingTransitionTiming({
    transitionId,
    stage: "next-card.prefetch",
    durationMs: 0,
    outcome,
  });
}
