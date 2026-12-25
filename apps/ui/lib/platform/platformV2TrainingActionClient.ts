import { dailyExerciseLimitReached, publishExerciseAllowanceChange } from "@/lib/training/dailyExerciseAllowance";
import { readTrainingActionReceipt } from "./trainingActionReceipt";
import { publishPlatformV2CardStateChanged } from "./platformV2CardStateChanges";
import {
  DEFAULT_PLATFORM_FETCH_TIMEOUT_MS,
  platformFetchWithDeadline,
} from "./platformFetchWithTimeout";
import {
  recordTrainingTransitionResponse,
  recordTrainingTransitionTiming,
} from "../training/trainingTransitionTiming";
import type {
  PlatformOrdinaryActionRequest,
  PlatformActionV2Response,
  PlatformSenseCardCapabilityV2,
} from "../../../../packages/shared/types/platformV2";

export type PlatformV2TrainingActionCapability =
  PlatformSenseCardCapabilityV2 & {
    actionId:
      | "start-learning"
      | "mark-known"
      | "undo-known"
      | "review-card";
  };

const PROGRESS_ACTION_AUTHORITATIVE_REQUEST_COUNT = 2;
// Bounds auth/session acquisition, client scheduling between attempts and
// response JSON parsing while still fitting inside a fresh 30s prefetch lease.
export const PLATFORM_V2_PROGRESS_ACTION_LEASE_SAFETY_MARGIN_MS = 4_000;
export const PLATFORM_V2_PROGRESS_ACTION_LEASE_WINDOW_MS =
  DEFAULT_PLATFORM_FETCH_TIMEOUT_MS *
    PROGRESS_ACTION_AUTHORITATIVE_REQUEST_COUNT +
  PLATFORM_V2_PROGRESS_ACTION_LEASE_SAFETY_MARGIN_MS;

export function isPlatformV2TrainingActionCapability(
  capability: PlatformSenseCardCapabilityV2,
): capability is PlatformV2TrainingActionCapability {
  return (
    capability.actionId === "start-learning" ||
    capability.actionId === "mark-known" ||
    capability.actionId === "undo-known" ||
    capability.actionId === "review-card"
  );
}

export function buildPlatformV2TrainingActionRequest(
  capability: PlatformV2TrainingActionCapability,
  clientEventId: string,
  trainingSessionId?: string,
): PlatformOrdinaryActionRequest {
  const session = trainingSessionId ? { trainingSessionId } : {};
  if (capability.actionId === "review-card") {
    return {
      actionId: capability.actionId,
      clientEventId,
      ...session,
      target: capability.target,
      reviewResult: capability.reviewResult,
    };
  }
  if (capability.actionId === "undo-known") {
    return {
      actionId: capability.actionId,
      clientEventId,
      ...session,
      target: capability.target,
    };
  }
  return {
    actionId: capability.actionId,
    clientEventId,
    ...session,
    target: capability.target,
  };
}

export async function performPlatformV2TrainingAction(
  capability: PlatformV2TrainingActionCapability,
  context: {
    userId?: string;
    transitionId?: string;
    trainingSessionId?: string;
    onRequestFrozen?: (request: PlatformOrdinaryActionRequest) => void;
  } = {},
): Promise<PlatformActionV2Response> {
  return performPlatformV2Action(
    capability,
    "/api/platform/v2/actions",
    context,
  );
}

export async function performPlatformV2LibraryAction(
  capability: PlatformV2TrainingActionCapability,
  context: {
    userId?: string;
    transitionId?: string;
    onRequestFrozen?: (request: PlatformOrdinaryActionRequest) => void;
  } = {},
): Promise<PlatformActionV2Response> {
  return performPlatformV2Action(
    capability,
    "/api/platform/v2/actions/library",
    context,
  );
}

async function performPlatformV2Action(
  capability: PlatformV2TrainingActionCapability,
  actionEndpoint:
    | "/api/platform/v2/actions"
    | "/api/platform/v2/actions/library",
  context: {
    userId?: string;
    transitionId?: string;
    trainingSessionId?: string;
    onRequestFrozen?: (request: PlatformOrdinaryActionRequest) => void;
  },
): Promise<PlatformActionV2Response> {
  const request = buildPlatformV2TrainingActionRequest(
    capability,
    crypto.randomUUID(),
    context.trainingSessionId,
  );
  context.onRequestFrozen?.(structuredClone(request));
  return submitFrozenPlatformV2Action(actionEndpoint, request, context.transitionId, context.userId);
}

export class PlatformTrainingActionError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export function submitQueuedPlatformV2TrainingAction(
  userId: string,
  request: PlatformOrdinaryActionRequest,
  transitionId?: string,
) {
  return submitFrozenPlatformV2Action("/api/platform/v2/actions", request, transitionId, userId);
}

async function submitFrozenPlatformV2Action(
  actionEndpoint: "/api/platform/v2/actions" | "/api/platform/v2/actions/library",
  request: PlatformOrdinaryActionRequest,
  transitionId?: string,
  userId?: string,
): Promise<PlatformActionV2Response> {
  const { response, payload } = await readTrainingActionReceipt(
    userId,
    (headers, signal) => submitPlatformV2TrainingAction(actionEndpoint, request, headers, signal, transitionId),
    (headers, signal) => reconcilePlatformV2TrainingAction(request.clientEventId, headers, signal, transitionId),
    response => response.json() as Promise<PlatformActionV2Response | { error?: string }>,
  );
  if (
    !response.ok ||
    !("contractVersion" in payload) ||
    payload.contractVersion !== "platform-action-v2" ||
    !payload.accepted
  ) {
    if (request.trainingSessionId && response.status === 409 && "error" in payload && payload.error === "state_conflict") {
      // A linked presentation can change even when its scheduler revision matches.
      publishPlatformV2CardStateChanged(request.target.entryId, false);
    }
    if ("error" in payload && payload.error === dailyExerciseLimitReached) {
      publishExerciseAllowanceChange({ userId, eventId: request.clientEventId, exhausted: true });
    }
    throw new PlatformTrainingActionError(
      "error" in payload && payload.error
        ? payload.error
        : "platform_v2_action_failed",
      response.status,
    );
  }
  if (request.actionId === "start-learning" || request.actionId === "review-card") {
    publishExerciseAllowanceChange({ userId, eventId: request.clientEventId, exhausted: false });
  }
  publishPlatformV2CardStateChanged(request.target.entryId);
  return payload;
}

function submitPlatformV2TrainingAction(
  actionEndpoint:
    | "/api/platform/v2/actions"
    | "/api/platform/v2/actions/library",
  request: PlatformOrdinaryActionRequest,
  headers: HeadersInit,
  signal: AbortSignal,
  transitionId?: string,
) {
  const correlatedHeaders = Object.fromEntries(new Headers(headers).entries());
  return timedActionRequest(
    transitionId,
    "review.mutation.request",
    "attempt-1",
    () =>
      platformFetchWithDeadline(actionEndpoint, {
        method: "POST",
        signal,
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          ...correlatedHeaders,
          "x-platform-action-attempt": "1",
        },
        body: JSON.stringify(request),
      }),
  );
}

function reconcilePlatformV2TrainingAction(
  clientEventId: string,
  headers: HeadersInit,
  signal: AbortSignal,
  transitionId?: string,
) {
  return timedActionRequest(
    transitionId,
    "review.reconciliation.request",
    "reconcile",
    () =>
      platformFetchWithDeadline("/api/platform/v2/actions/reconcile", {
        method: "POST",
        signal,
        credentials: "same-origin",
        cache: "no-store",
        headers,
        body: JSON.stringify({ clientEventId }),
      }),
  );
}

async function timedActionRequest(
  transitionId: string | undefined,
  stage: "review.mutation.request" | "review.reconciliation.request",
  outcomePrefix: string,
  request: () => Promise<Response>,
) {
  if (!transitionId) return request();
  const startedAt = performance.now();
  try {
    const response = await request();
    recordTrainingTransitionResponse(
      transitionId,
      stage,
      startedAt,
      response,
      `${outcomePrefix}-http-${response.status}`,
    );
    return response;
  } catch (error) {
    recordTrainingTransitionTiming({
      transitionId,
      stage,
      durationMs: performance.now() - startedAt,
      outcome: `${outcomePrefix}-transport-error`,
    });
    throw error;
  }
}
