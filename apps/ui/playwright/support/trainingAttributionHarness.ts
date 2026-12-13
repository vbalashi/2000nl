import type { Page, Route } from "@playwright/test";
import { emptyTrainingSetups } from "../../lib/training/setups/model";
import { emptyMaterialPreferences } from "../../lib/training/material/model";
import {
  buildFakeSupabaseSession,
  installSupabaseSession,
} from "../utils/supabaseTestSession";
import {
  buildTrainingVisualFixtureBundle,
  type TrainingVisualState,
} from "./trainingVisualFixtureProfile";
import type {
  PlatformHeadwordGroupV2,
  PlatformSenseCardCapabilityV2,
} from "../../../../packages/shared/types/platformV2";

/** Explicit current-card fixture: lookup/prefetch cannot create a display permit. */
export async function installCurrentTrainingCardFixture(page: Page, options: {
  sessionId: string;
  resolveGroup: (entryId: string) => PlatformHeadwordGroupV2 | undefined;
  lookaheadMember?: (offset: number) => string | undefined;
}) {
  const acknowledgements: Record<string, unknown>[] = [];
  const reads: Record<string, unknown>[] = [];
  const reservations: Record<string, unknown>[] = [];
  const promotions: Record<string, unknown>[] = [];
  let reserved: { permitId: string; entryId: string; cardTypeId: string } | null = null;
  const permits = new Map<string, { sessionId: string; entryId: string; cardTypeId: string }>();
  await page.route("**/api/platform/v2/training/current-card", async route => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    const group = typeof body.entryId === "string" ? options.resolveGroup(body.entryId) : undefined;
    const entry = group?.entries.find(candidate => candidate.kind === "sense-card" && candidate.entryId === body.entryId);
    const deny = () => route.fulfill({ status: 409, json: { error: "training_current_card_unavailable" } });
    if (route.request().method() !== "POST" || body.sessionId !== options.sessionId || entry?.kind !== "sense-card") return deny();
    if (body.operation === "acknowledge") {
      if (body.sourceVersion !== entry.sourceVersion || !Number.isSafeInteger(body.sourceVersion) || typeof body.stateRevision !== "string" || !["word-to-definition", "definition-to-word"].includes(String(body.cardTypeId))) return deny();
      if (body.stateRevision !== (entry.card?.stateRevision ?? "untracked")) return deny();
      acknowledgements.push({ ...body });
      const permitId = `75400000-0000-4000-8000-${String(acknowledgements.length).padStart(12, "0")}`;
      permits.set(permitId, { sessionId: options.sessionId, entryId: entry.entryId, cardTypeId: String(body.cardTypeId) });
      return route.fulfill({ json: { permitId, expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(), runGeneration: 1 } });
    }
    if (options.lookaheadMember && body.operation === "reserve-next") {
      if (options.lookaheadMember(1) !== entry.entryId || body.sourceVersion !== entry.sourceVersion ||
          body.stateRevision !== (entry.card?.stateRevision ?? "untracked")) return deny();
      reservations.push({ ...body });
      reserved = { entryId: entry.entryId, cardTypeId: String(body.cardTypeId),
        permitId: `75410000-0000-4000-8000-${String(reservations.length).padStart(12, "0")}` };
      return route.fulfill({ json: { permitId: reserved.permitId, runGeneration: 1,
        expiresAt: new Date(Date.now() + 120_000).toISOString() } });
    }
    if (options.lookaheadMember && body.operation === "promote-next") {
      if (!reserved || reserved.permitId !== body.permitId || reserved.entryId !== entry.entryId ||
          reserved.cardTypeId !== body.cardTypeId || options.lookaheadMember(0) !== entry.entryId) return deny();
      promotions.push({ ...body });
      permits.set(reserved.permitId, { ...reserved, sessionId: options.sessionId });
      return route.fulfill({ json: { permitId: reserved.permitId, runGeneration: 1,
        expiresAt: new Date(Date.now() + 120_000).toISOString() } });
    }
    if (body.operation === "read") {
      const permit = permits.get(String(body.permitId));
      if (!permit || permit.sessionId !== body.sessionId || permit.entryId !== body.entryId || (permit.cardTypeId !== body.cardTypeId && body.cardTypeId !== "word-to-definition")) return deny();
      reads.push({ ...body });
      return route.fulfill({ json: {
        contractVersion: "platform-lookup-v2", query: group!.header.text,
        request: { contentLanguageCode: body.contentLanguageCode, translationTargetLanguageCode: body.translationTargetLanguageCode, cardTypeId: body.cardTypeId, intent: "training-review" },
        groups: [{ ...group, entries: [entry], senseCount: 1, entryCount: 1 }],
        page: { selectedTierComplete: true, nextGroupCursor: null },
      } });
    }
    return deny();
  });
  return { acknowledgements, reads, reservations, promotions };
}

export const TRAINING_ATTRIBUTION_THRESHOLD_MS = 1_000;
export const TRAINING_ATTRIBUTION_TRANSITIONS = 20;

export type TrainingTimingEvent = {
  transitionId: string;
  stage: string;
  durationMs: number;
  outcome: string;
  recordedAtMs: number;
  observedAtMs: number;
  monotonicStartedAtMs: number;
  monotonicEndedAtMs: number;
  requestId?: string;
  serverTiming?: string;
};

type VisibleStateObservation = {
  atMs: number;
  kind: "loading-state" | "ready-control";
  text: string;
};

export type TrainingAttributionCapture = {
  timings: TrainingTimingEvent[];
  visibleStates: VisibleStateObservation[];
};

export type TrainingAttributionCategory =
  | "auth"
  | "hydration"
  | "selection/scheduler"
  | "lookup"
  | "translation/audio preparation"
  | "mutation"
  | "network"
  | "render"
  | "end-to-end";

export type TrainingAttributionProfileReport = {
  profile: { name: string; width: number; height: number };
  acceptedTransitions: number;
  completedSessions: number;
  actionPaths: { learn: number; review: number };
  acceptedTransitionSummary: DurationSummary;
  initialContinue: {
    transitionId: string;
    durationMs: number;
    visibleStates: VisibleStateObservation[];
  } | null;
  prefetchByTransition: Array<{
    transitionId: string;
    outcomes: string[];
  }>;
  prefetchLifecycleCoverage: Record<"hit" | "miss" | "cancel" | "fallback", boolean>;
  timingEventCount: number;
  transitionIds: string[];
  requestIds: string[];
  visibleStates: VisibleStateObservation[];
  requiredSurfaces: Record<string, boolean>;
  missingRequiredSurfaces: string[];
  summary: Record<string, DurationSummary>;
  overThreshold: Array<
    TrainingTimingEvent & {
      category: TrainingAttributionCategory;
      componentStages: string[];
      causalAttribution: {
        rule: string;
        causalCategories: TrainingAttributionCategory[];
        observedCategoryDurations: Partial<Record<TrainingAttributionCategory, number>>;
        criticalPath: Array<{
          category: TrainingAttributionCategory;
          stage: string;
          durationMs: number;
          monotonicStartedAtMs: number;
          monotonicEndedAtMs: number;
        }>;
        criticalPathDurationMs: number;
        residualMs: number;
      } | null;
    }
  >;
  unclassifiedOverThreshold: TrainingTimingEvent[];
  scenarioRequestCount: number;
  bootstrapReads: {
    contract: "auth-preferences-before-training-scope-and-scenarios";
    auth: TrainingTimingEvent | null;
    independent: TrainingTimingEvent[];
    /** @deprecated Historical three-way overlap; retained as measured evidence. */
    overlapMs: number;
    /** @deprecated Historical three-way overlap; retained as measured evidence. */
    overlapProven: boolean;
    authBeforePreferences: boolean;
    preferencesBeforeScope: boolean;
    preferencesBeforeScenarios: boolean;
    scopeScenariosOverlapMs: number;
    scopeScenariosOverlapProven: boolean;
  };
};

type DurationSummary = {
  count: number;
  p50: number;
  p95: number;
  max: number;
};

type FixtureEntry = {
  id: string;
  headword: string;
  part_of_speech: string;
  gender: string;
  raw: { meanings: Array<{ definition: string; example: string; links: [] }> };
};

const entries: FixtureEntry[] = Array.from({ length: 64 }, (_, index) => ({
  id: `attribution-word-${index + 1}`,
  headword: index === 0 ? "huis" : `woord${index + 1}`,
  part_of_speech: "substantief",
  gender: index === 0 ? "het" : "de",
  raw: {
    meanings: [
      {
        definition: `Deterministische definitie ${index + 1}.`,
        example: `Dit is voorbeeldzin ${index + 1}.`,
        links: [],
      },
    ],
  },
}));

const fixtureEntries = entries;

const defaultUserSession = {
  id: "training-attribution-user",
  email: "test@2000nl.test",
};

export async function setupAuthenticatedTrainingAttributionPage(
  page: Page,
  injectedDelayMs: number,
  options: {
    /** A UUID principal enables the real account event/reconciliation lifecycle. */
    userId?: string;
    /** Preserve the real controller while exercising multi-meaning article states. */
    /** Install routes without installing auth or navigating, for staged bootstrap tests. */
    deferNavigation?: boolean;
    /** Product admission is separate from the fixture Auth session. */
    admissionStatus?: "approved" | "pending";
    transformLookupGroup?: (group: PlatformHeadwordGroupV2) => PlatformHeadwordGroupV2;
    invalidEntryIds?: string[];
    projectionMissingEntryIds?: string[];
    abortFirstActionAfterMs?: number;
    abortActionNumber?: number;
    reconcileDelayMs?: number;
    bootstrapReadDelayMs?: number;
    accountLanguageCode?: string;
    /** Delay the active-scope/list hydration request independently of other bootstrap reads. */
    activeScopeDelayMs?: number;
    /** Delay the authoritative list summary used to resolve the saved scope. */
    listSummaryDelayMs?: number;
    /** Delay scheduler selection so the attribution test covers a slow card pick. */
    schedulerDelayMs?: number;
    /** Delay the owned-session selector independently from setup hydration. */
    sessionSelectionDelayMs?: number;
    /** Delay the scoped training statistics RPC independently from card selection. */
    statsDelayMs?: number;
    lookupDelayMs?: number;
    actionDelayMs?: number;
    oneAhead?: boolean;
    advanceLeaseClockMs?: number;
    advanceLeaseClockOnAction?: number;
    forceOnDemandLookupEveryAction?: boolean;
    schedulerOutcomes?: Array<"statement-timeout" | "card" | "empty">;
    sessionPlannedTotal?: number;
    sessionCardMode?: "word-to-definition" | "definition-to-word";
    newCollectionEntry?: { id: string; headword: string; definition: string };
    sessionOutcomes?: Array<"statement-timeout" | "card" | "empty">;
    /** One valid deterministic state used only for visual QA. */
    visualProfile?: TrainingVisualState;
    definitionText?: string;
    /** Account appearance/reading preferences for layout acceptance, never production defaults. */
    settingsOverrides?: Record<string, unknown>;
    /** Diagnostic reporting validates dictionary entry UUIDs before transport. */
    useUuidEntryIds?: boolean;
    /** Attention delivery validates owned session UUIDs independently of entry IDs. */
    useUuidSessionId?: boolean;
    /** Use the local app's dev-only test login instead of installing a mocked session. */
    devTestLogin?: boolean;
  } = {},
) {
  const userSession = { ...defaultUserSession, id: options.userId ?? defaultUserSession.id };
  const fixtureSessionId = options.useUuidSessionId ? "40710000-0000-4000-8000-000000000001" : "training-session-fixture";
  const collectionEntry = options.newCollectionEntry;
  const plannedTotal = collectionEntry ? 1 : options.sessionPlannedTotal;
  const entries: FixtureEntry[] = collectionEntry ? [{ ...fixtureEntries[0]!, id: collectionEntry.id, headword: collectionEntry.headword,
    gender: "de", raw: { meanings: [{ definition: collectionEntry.definition, example: "", links: [] }] },
  }] : options.useUuidEntryIds ? fixtureEntries.map((entry, index) => ({
    ...entry, id: `40700000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  })) : fixtureEntries;
  let nextEntryIndex = 0;
  let actionCount = 0;
  let requestSequence = 0;
  let delayNextFallback = false;
  let lifecycleScenariosEnabled = false;
  let backgroundScenarioIndex = 0;
  let expectOnDemandSelection = false;
  let sessionOnDemandReady = false;
  let acceptedScenario: "hit" | "miss" | "fallback" = "hit";
  let slowEligibleCount = 0;
  const schedulerRequests: Record<string, unknown>[] = [];
  const sessionPlanRequests: Record<string, unknown>[] = [];
  const sessionStartRequests: Record<string, unknown>[] = [];
  const sessionRequests: Record<string, unknown>[] = [];
  const activeScopeRequests: Record<string, unknown>[] = [];
  const progressActionRequests: Record<string, unknown>[] = [];
  const progressActionReconciliationRequests: Record<string, unknown>[] = [];
  const projectionLookupRequests: Record<string, unknown>[] = [];
  const unavailableSessionRequests: Record<string, unknown>[] = [];
  const sessionMembers = entries.slice(0, plannedTotal ?? 50);
  const accountLanguageCode = options.accountLanguageCode ?? "nl";
  const defaultPlan = {
    plannedNew: Math.ceil((plannedTotal ?? 50) * 0.6),
    plannedReview: Math.floor((plannedTotal ?? 50) * 0.4),
    plannedPractice: 0,
    plannedTotal: plannedTotal ?? 50,
    plannedAt: new Date(0).toISOString(),
  };
  const consumedSessionEntryIds = new Set<string>();
  const knownChoiceRequests: Record<string, unknown>[] = [];
  const unavailableSessionEntryIds = new Set<string>();
  const statsRequests: Record<string, unknown>[] = [];
  const requestTimes = {
    scheduler: [] as number[],
    stats: [] as number[],
    projection: [] as number[],
  };
  const scenarioRequests: Record<string, unknown>[] = [];
  const failWarmupLookupsForEntries = new Set<string>();
  const lookupAttempts = new Map<string, number>();
  const invalidEntryIds = new Set(options.invalidEntryIds ?? []);
  const projectionMissingEntryIds = new Set(
    options.projectionMissingEntryIds ?? [],
  );
  let abortFirstAction = options.abortFirstActionAfterMs !== undefined;
  let pendingActionReceipt: Record<string, unknown> | null = null;
  const splitDelayMs = injectedDelayMs > 0 ? Math.ceil(injectedDelayMs * 0.55) : 0;
  const visualBundle = options.visualProfile
    ? buildTrainingVisualFixtureBundle(options.visualProfile, entries, { diagnosticReportReady: options.useUuidEntryIds, definitionText: options.definitionText })
    : null;
  const visualFixture = visualBundle && plannedTotal !== undefined
    ? { ...visualBundle, plan: { ...visualBundle.plan, plannedNew: plannedTotal, plannedReview: 0, plannedTotal: plannedTotal } }
    : visualBundle;
  const accountPreferences: Record<string, unknown> = {
    ...(visualFixture?.settings.preferences ?? { onboardingCompleted: true }),
    ...(options.settingsOverrides?.preferences as Record<string, unknown> | undefined),
  };
  const schedulerOutcomes = [...(options.schedulerOutcomes ?? [])];
  const sessionOutcomes = [...(options.sessionOutcomes ?? [])];

  const consumeSessionMember = (body: Record<string, unknown>) => {
    const sessionId = body.trainingSessionId;
    const target = body.target;
    const entryId =
      target && typeof target === "object" && !Array.isArray(target)
        ? (target as Record<string, unknown>).entryId
        : undefined;
    if (
      sessionId === fixtureSessionId &&
      typeof entryId === "string"
    ) {
      consumedSessionEntryIds.add(entryId);
    }
  };

  const correlatedHeaders = (surface: string) => {
    requestSequence += 1;
    return {
      "content-type": "application/json",
      "x-request-id": `attribution-${surface}-${requestSequence}`,
      "server-timing": "route.total;dur=5, fixture.db;dur=2",
    };
  };
  const fulfillJson = (
    route: Route,
    body: unknown,
    surface = "rest",
    status = 200,
  ) =>
    route.fulfill({
      status,
      headers: correlatedHeaders(surface),
      body: JSON.stringify(body),
    });

  // Keep visual-only captures focused on the product surface; the harness
  // intentionally replaces platform data and therefore cannot satisfy the
  // development server's real database-contract health probe.
  if (options.visualProfile) {
    await page.route("**/api/health**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ status: "ok", checks: {} }),
      }),
    );
  }

  // Fake Auth alone is not product admission. Keep strict no-network fixtures
  // explicit about the independent startup decision before preferences load.
  await page.route("**/api/admission", async (route) => {
    if (route.request().method() !== "POST") return fulfillJson(route, { error: "method_not_allowed" }, "admission", 405);
    if (!/^Bearer \S+$/.test(route.request().headers().authorization ?? "")) return fulfillJson(route, { error: "unauthorized" }, "admission", 401);
    await fulfillJson(route, { enabled: true, status: options.admissionStatus ?? "approved", mode: "approval-required" }, "admission");
  });

  await page.route("**/auth/v1/user**", async (route) => {
    if (route.request().method().toUpperCase() === "OPTIONS") {
      await route.fulfill({ status: 204, body: "" });
      return;
    }
    await fulfillJson(route, userSession, "auth");
  });

  // These reads moved from browser-only presets to account-owned endpoints.
  // Keep the fixture self-contained; its fake principal must never reach the real server.
  let setupSnapshot = emptyTrainingSetups();
  let materialSnapshot = emptyMaterialPreferences();
  await page.route("**/api/training/setups", async (route) => {
    if (route.request().method() === "PUT") {
      const { document } = route.request().postDataJSON();
      setupSnapshot = { revision: setupSnapshot.revision + 1, document };
    }
    await fulfillJson(route, setupSnapshot, "setups");
  });
  await page.route("**/api/training/availability", async (route) => {
    await fulfillJson(route, {
      dueToday: collectionEntry ? 0 : 3,
      totalReviews: collectionEntry ? 0 : 8,
      newCards: collectionEntry ? 1 : 4,
      studyDay: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString().slice(0, 10),
      timezone: "UTC",
      asOf: new Date().toISOString(),
    }, "recipe-availability");
  });
  await page.route("**/api/settings/material", async (route) => {
    if (route.request().method() === "PUT") {
      const { document } = route.request().postDataJSON();
      materialSnapshot = { revision: materialSnapshot.revision + 1, document };
    }
    await fulfillJson(route, materialSnapshot, "material-preferences");
  });

  await page.route("**/api/platform/v2/lookup", async (route) => {
    const body = route.request().postDataJSON?.() ?? {};
    projectionLookupRequests.push({ ...body });
    requestTimes.projection.push(Date.now());
    await wait(options.lookupDelayMs ?? 0);
    const entryId = typeof body.entryId === "string" ? body.entryId : "";
    const entry = entries.find((candidate) => candidate.id === entryId);
    if (projectionMissingEntryIds.has(entryId)) {
      await fulfillJson(
        route,
        { error: "presentation_identity_incomplete" },
        "lookup-projection-missing",
        409,
      );
      return;
    }
    const attempt = (lookupAttempts.get(entryId) ?? 0) + 1;
    lookupAttempts.set(entryId, attempt);
    if (failWarmupLookupsForEntries.has(entryId) && attempt <= 2) {
      await fulfillJson(
        route,
        { contractVersion: "fixture-contract-mismatch" },
        "lookup-fallback",
      );
      return;
    }
    await fulfillJson(
      route,
      {
        contractVersion: "platform-lookup-v2",
        query:
          typeof body.query === "string"
            ? body.query
            : (entry?.headword ?? entryId),
        request: {
          contentLanguageCode: body.contentLanguageCode ?? "nl",
          translationTargetLanguageCode:
            body.translationTargetLanguageCode ?? "ru",
          cardTypeId: body.cardTypeId ?? "word-to-definition",
          intent: "training-review",
        },
        groups: entry ? [(() => {
          const group = collectionEntry ? buildLookupGroup(entry, false) : visualFixture ? visualFixture.lookupGroups[entry.id]!
            : buildLookupGroup(entry, entries.indexOf(entry) < 3, invalidEntryIds.has(entry.id));
          return options.transformLookupGroup?.(group) ?? group;
        })()] : [],
        page: { selectedTierComplete: true, nextGroupCursor: null },
      },
      "lookup",
    );
  });

  const meaningProgress = (entryId: string, known: string[] = []) => ({
    entryId, headword: entries.find(entry => entry.id === entryId)?.headword ?? "fixture",
    exclusionId: null, revision: "a".repeat(64),
    directions: ["word-to-definition", "definition-to-word"].map(cardTypeId => ({
      cardTypeId, stateRevision: "untracked", phase: "new", presentations: 0,
      gradedAttempts: 0, lastGrade: null, lastReviewedAt: null, nextReviewAt: null,
      stability: null, difficulty: null,
      knownMarkId: known.includes(cardTypeId) ? `known-${cardTypeId}` : null,
      knownMarkRevision: known.includes(cardTypeId) ? "1" : null,
      knownMarkedAt: known.includes(cardTypeId) ? "2026-11-12T10:00:00Z" : null,
    })),
  });
  await page.route("**/api/training/meaning-progress?*", async route => {
    const entryId = new URL(route.request().url()).searchParams.get("entryId")!;
    await fulfillJson(route, meaningProgress(entryId), "meaning-progress");
  });
  await page.route("**/api/training/known-choice", async route => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    knownChoiceRequests.push(body);
    consumeSessionMember({trainingSessionId:body.trainingSessionId,target:{entryId:body.entryId}});
    await fulfillJson(route, {
      status: "accepted", clientEventId: body.clientEventId, entryId: body.entryId,
      trainingSessionId: body.trainingSessionId, consumption: {status:"consumed"},
      progress: meaningProgress(String(body.entryId), body.knownDirections as string[]),
    }, "known-choice");
  });

  await page.route("**/api/platform/v2/actions", async (route) => {
    const body = route.request().postDataJSON?.() ?? {};
    progressActionRequests.push({ ...body });
    actionCount += 1;
    if (
      options.advanceLeaseClockMs &&
      actionCount === options.advanceLeaseClockOnAction
    ) {
      await page.evaluate((advanceMs) => {
        const clock = window as typeof window & {
          __trainingLeaseClockOffsetMs?: number;
        };
        clock.__trainingLeaseClockOffsetMs =
          (clock.__trainingLeaseClockOffsetMs ?? 0) + advanceMs;
      }, options.advanceLeaseClockMs);
    }
    if (
      abortFirstAction &&
      actionCount === (options.abortActionNumber ?? 1)
    ) {
      abortFirstAction = false;
      pendingActionReceipt = { ...body };
      await wait(options.abortFirstActionAfterMs ?? 0);
      await route.abort("timedout");
      return;
    }
    await wait(options.actionDelayMs ?? 0);
    if (acceptedScenario !== "hit") slowEligibleCount += 1;
    const injectThisTransition =
      splitDelayMs > 0 &&
      acceptedScenario !== "hit" &&
      slowEligibleCount % 4 === 0;
    if (injectThisTransition) {
      await wait(splitDelayMs);
      delayNextFallback = true;
    }
    await fulfillJson(
      route,
      {
        contractVersion: "platform-action-v2",
        actionId: body.actionId,
        clientEventId: body.clientEventId,
        accepted: true,
        card: {
          cardTypeId: "word-to-definition",
          scheduler: { phase: "learning", repeatCount: 3 },
          knownMark: null,
          stateRevision: `accepted-${actionCount}`,
        },
      },
      "action",
    );
    consumeSessionMember(body);
    sessionOnDemandReady = true;
  });

  await page.route("**/api/platform/v2/actions/reconcile", async (route) => {
    await wait(options.reconcileDelayMs ?? 0);
    const body = route.request().postDataJSON?.() ?? {};
    progressActionReconciliationRequests.push({ ...body });
    if (
      !pendingActionReceipt ||
      body.clientEventId !== pendingActionReceipt.clientEventId
    ) {
      await fulfillJson(
        route,
        { error: "action_receipt_not_found" },
        "action-reconcile",
        404,
      );
      return;
    }
    await fulfillJson(
      route,
      {
        contractVersion: "platform-action-v2",
        actionId: pendingActionReceipt.actionId,
        clientEventId: pendingActionReceipt.clientEventId,
        accepted: true,
        card: {
          cardTypeId: "word-to-definition",
          scheduler: { phase: "learning", repeatCount: 1 },
          knownMark: null,
          stateRevision: `reconciled-${actionCount}`,
        },
      },
      "action-reconcile",
    );
    consumeSessionMember(pendingActionReceipt);
    sessionOnDemandReady = true;
    pendingActionReceipt = null;
  });

  await page.route("**/api/platform/v1/audio/resolve", async (route) => {
    await fulfillJson(
      route,
      { asset: { url: "data:audio/mpeg;base64,SUQz" } },
      "audio",
    );
  });

  await page.route("**/rest/v1/**", async (route) => {
    const request = route.request();
    const method = request.method().toUpperCase();
    if (method === "OPTIONS") {
      await route.fulfill({ status: 204, body: "" });
      return;
    }
    const url = new URL(request.url());
    const pathname = url.pathname;
    const body = request.postDataJSON?.() ?? {};

    if (pathname.endsWith("/rpc/read_training_start_generation")) {
      await fulfillJson(route, sessionStartRequests.length, "start-generation");
      return;
    }

    if (pathname.endsWith("/rpc/start_training_session")) {
      sessionStartRequests.push({ ...body });
      consumedSessionEntryIds.clear();
      unavailableSessionEntryIds.clear();
      sessionOnDemandReady = false;
      await fulfillJson(
        route,
        visualFixture
          ? { sessionId: fixtureSessionId, ...visualFixture.plan }
          : { sessionId: fixtureSessionId, ...defaultPlan },
        "start-session",
      );
      return;
    }

    if (pathname.endsWith("/rpc/get_training_session_plan")) {
      sessionPlanRequests.push({ ...body });
      await fulfillJson(
        route,
        visualFixture
          ? visualFixture.plan
          : defaultPlan,
        "session-plan",
      );
      return;
    }

    if (pathname.endsWith("/rpc/get_training_session_snapshot")) {
      const plan = visualFixture
        ? visualFixture.plan
        : defaultPlan;
      await fulfillJson(
        route,
        {
          sessionId: fixtureSessionId,
          runStatus: "active",
          runGeneration: 1,
          sessionSize: plan.plannedTotal,
          ...plan,
          completedActions: consumedSessionEntryIds.size,
          completionReason: null,
          members: sessionMembers
            .slice(0, plan.plannedTotal)
            .map((entry, index) => ({
              ordinal: index + 1,
              entryId: entry.id,
              cardTypeId: options.sessionCardMode ?? "word-to-definition",
              queueSource: index < plan.plannedNew ? "new" : "review",
              consumedAt: consumedSessionEntryIds.has(entry.id)
                ? new Date(0).toISOString()
                : null,
              unavailableAt: unavailableSessionEntryIds.has(entry.id)
                ? new Date(0).toISOString()
                : null,
              unavailableReason: unavailableSessionEntryIds.has(entry.id)
                ? "model-invalid"
                : null,
            })),
        },
        "session-snapshot",
      );
      return;
    }

    if (pathname.endsWith("/rpc/get_next_card")) {
      schedulerRequests.push({ ...body });
      requestTimes.scheduler.push(Date.now());
      await wait(options.schedulerDelayMs ?? 0);
      const forcedOutcome = schedulerOutcomes.shift();
      if (forcedOutcome === "statement-timeout") {
        await fulfillJson(
          route,
          {
            code: "57014",
            details: null,
            hint: null,
            message: "canceling statement due to statement timeout",
          },
          "scheduler-timeout",
          500,
        );
        return;
      }
      if (forcedOutcome === "empty") {
        await fulfillJson(route, [], "scheduler-empty");
        return;
      }
      if (forcedOutcome === "card") {
        await fulfillJson(
          route,
          [buildSchedulerEntry(entries[nextEntryIndex]!)],
          "scheduler-card",
        );
        return;
      }
      const excludedCardKeys = Array.isArray(body.p_exclude_card_keys)
        ? body.p_exclude_card_keys
        : [];
      if (
        options.forceOnDemandLookupEveryAction &&
        excludedCardKeys.length > 0
      ) {
        if (!sessionOnDemandReady) {
          // A forced empty result is a prefetch miss; the next selection is
          // the authoritative on-demand fallback, not another lifecycle miss.
          if (lifecycleScenariosEnabled) expectOnDemandSelection = true;
          await fulfillJson(route, [], "scheduler-prefetch-miss");
          return;
        }
        sessionOnDemandReady = false;
      }
      if (lifecycleScenariosEnabled && excludedCardKeys.length > 0) {
        if (expectOnDemandSelection) {
          expectOnDemandSelection = false;
          if (delayNextFallback) {
            delayNextFallback = false;
            await wait(splitDelayMs);
          }
          nextEntryIndex = Math.min(nextEntryIndex + 1, entries.length - 1);
          await fulfillJson(
            route,
            [buildSchedulerEntry(entries[nextEntryIndex]!)],
            "scheduler-fallback",
          );
          return;
        }
        backgroundScenarioIndex += 1;
        const scenario = (["hit", "miss", "fallback"] as const)[
          (backgroundScenarioIndex - 1) % 3
        ]!;
        acceptedScenario = scenario;
        if (scenario === "miss") {
          expectOnDemandSelection = true;
          await fulfillJson(route, [], "scheduler-prefetch-miss");
          return;
        }
        nextEntryIndex = Math.min(nextEntryIndex + 1, entries.length - 1);
        if (scenario === "fallback") {
          // Fail both the original background warmup and the pre-action lease
          // refresh so this lifecycle fixture still exercises consumption's
          // authoritative on-demand fallback.
          failWarmupLookupsForEntries.add(entries[nextEntryIndex]!.id);
          expectOnDemandSelection = true;
        }
      } else if (excludedCardKeys.length > 0) {
        acceptedScenario = "hit";
        if (delayNextFallback) {
          delayNextFallback = false;
          await wait(splitDelayMs);
        }
        nextEntryIndex = Math.min(nextEntryIndex + 1, entries.length - 1);
      }
      await fulfillJson(route, [buildSchedulerEntry(entries[nextEntryIndex]!)], "scheduler");
      return;
    }

    if (pathname.endsWith("/rpc/get_next_training_session_card")) {
      sessionRequests.push({ ...body });
      await wait(options.sessionSelectionDelayMs ?? 0);
      const forcedOutcome = sessionOutcomes.shift();
      if (forcedOutcome === "statement-timeout") {
        await fulfillJson(
          route,
          {
            code: "57014",
            details: null,
            hint: null,
            message: "canceling statement due to statement timeout",
          },
          "session-card-timeout",
          500,
        );
        return;
      }
      if (forcedOutcome === "empty") {
        await fulfillJson(route, [], "session-card-empty");
        return;
      }
      if (forcedOutcome === "card") {
        await fulfillJson(route, buildSchedulerEntry(entries[nextEntryIndex]!, options.sessionCardMode), "session-card");
        return;
      }
      const excludedCardKeys = Array.isArray(body.p_exclude_card_keys)
        ? body.p_exclude_card_keys.filter(
            (value: unknown): value is string => typeof value === "string",
          )
        : [];
      const invalidEntry = entries.find(
        (entry) =>
          (invalidEntryIds.has(entry.id) ||
            projectionMissingEntryIds.has(entry.id)) &&
          !unavailableSessionEntryIds.has(entry.id),
      );
      const isInvalidPreparedCandidate =
        Boolean(invalidEntry) &&
        sessionRequests.length >= 2 &&
        sessionRequests.length <= 3 &&
        !excludedCardKeys.includes(`${invalidEntry!.id}:word-to-definition`);
      if (
        options.forceOnDemandLookupEveryAction &&
        excludedCardKeys.length > 0 &&
        !sessionOnDemandReady
      ) {
        // An empty prefetch must be followed by a real authoritative selection.
        if (lifecycleScenariosEnabled) expectOnDemandSelection = true;
        await fulfillJson(route, [], "session-prefetch-miss");
        return;
      }
      if (options.forceOnDemandLookupEveryAction && excludedCardKeys.length > 0) {
        sessionOnDemandReady = false;
      }
      if (lifecycleScenariosEnabled && excludedCardKeys.length > 0) {
        if (expectOnDemandSelection) {
          expectOnDemandSelection = false;
        } else {
          backgroundScenarioIndex += 1;
          const scenario = (["hit", "miss", "fallback"] as const)[
            (backgroundScenarioIndex - 1) % 3
          ]!;
          acceptedScenario = scenario;
          if (scenario === "miss") {
            expectOnDemandSelection = true;
            await fulfillJson(route, [], "session-prefetch-miss");
            return;
          }
          if (scenario === "fallback") {
            const nextEntry = sessionMembers.find(
              (candidate) =>
                !consumedSessionEntryIds.has(candidate.id) &&
                !unavailableSessionEntryIds.has(candidate.id) &&
                !excludedCardKeys.includes(`${candidate.id}:word-to-definition`),
            );
            if (nextEntry) failWarmupLookupsForEntries.add(nextEntry.id);
            expectOnDemandSelection = true;
          }
        }
      }
      const entry = isInvalidPreparedCandidate
        ? invalidEntry!
        : sessionMembers.find(
            (candidate) =>
              !consumedSessionEntryIds.has(candidate.id) &&
              !unavailableSessionEntryIds.has(candidate.id) &&
              !excludedCardKeys.includes(`${candidate.id}:word-to-definition`),
          );
      await fulfillJson(
        route,
        entry ? buildSchedulerEntry(entry, options.sessionCardMode) : [],
        "session-card",
      );
      return;
    }

    if (pathname.endsWith("/rpc/mark_training_session_member_unavailable")) {
      unavailableSessionRequests.push({ ...body });
      const entryId =
        typeof body.p_entry_id === "string" ? body.p_entry_id : null;
      if (entryId) unavailableSessionEntryIds.add(entryId);
      await fulfillJson(
        route,
        {
          status: "unavailable",
          ordinal: sessionMembers.findIndex((entry) => entry.id === entryId) + 1,
          reason: body.p_reason ?? "model-invalid",
          remaining: Math.max(
            0,
            sessionMembers.length - unavailableSessionEntryIds.size,
          ),
        },
        "session-unavailable",
      );
      return;
    }

    if (pathname.endsWith("/rpc/get_learning_preferences")) {
      await wait(options.bootstrapReadDelayMs ?? 0);
      await fulfillJson(route, learningPreferences(accountLanguageCode), "preferences");
      return;
    }
    if (pathname.endsWith("/rpc/get_training_scenarios")) {
      scenarioRequests.push({ ...body });
      await wait(options.bootstrapReadDelayMs ?? 0);
      await fulfillJson(
        route,
        [
          {
            id: "understanding",
            name_en: "Understanding",
            name_nl: "Begrip",
            card_modes: ["word-to-definition"],
            graduation_threshold: 21,
            enabled: true,
            sort_order: 1,
          },
        ],
        "scenarios",
      );
      return;
    }
    if (pathname.endsWith("/rpc/get_scenario_stats")) {
      await fulfillJson(
        route,
        {
          learned: 0,
          in_progress: 1,
          new: entries.length - 1,
          total: entries.length,
          scenario_id: "understanding",
          card_modes: ["word-to-definition"],
          graduation_threshold: 21,
        },
        "scenario-stats",
      );
      return;
    }
    if (pathname.endsWith("/rpc/get_user_list_memberships_for_entries")) {
      await fulfillJson(route, [], "entry-list-memberships");
      return;
    }
    if (pathname.endsWith("/rpc/get_available_word_lists")) {
      await fulfillJson(
        route,
        body.p_list_type === "user" ? [] : [wordListSummary(accountLanguageCode)],
        "lists",
      );
      return;
    }
    if (pathname.endsWith("/rpc/read_learner_configuration_v1")) {
      await fulfillJson(route, { trainingQuestionReminder: false, learningLanguageChoices: null }, "learner-configuration");
      return;
    }
    if (pathname.endsWith("/rpc/get_available_learning_languages")) {
      await fulfillJson(
        route,
        [
          {
            code: accountLanguageCode,
            label: accountLanguageCode === "nl" ? "Nederlands" : "English",
            dictionary_count: 1,
            curated_list_count: 1,
            user_list_count: 0,
            has_training_eligible_lists: true,
          },
        ],
        "languages",
      );
      return;
    }
    if (pathname.endsWith("/rpc/library_source_keys_v1")) {
      const keys = body.p_language_code === accountLanguageCode ? [`collection:${wordListSummary(accountLanguageCode).id}`] : [];
      await fulfillJson(route, keys, "library-source-keys");
      return;
    }
    if (pathname.endsWith("/rpc/training_source_keys_v1")) {
      const keys = body.p_language_code === accountLanguageCode ? [`curated:${wordListSummary(accountLanguageCode).id}`] : [];
      await fulfillJson(route, keys, "training-source-keys");
      return;
    }
    if (pathname.endsWith("/rpc/get_enabled_curated_training_list_ids_v1")) {
      await fulfillJson(route, [{ id: wordListSummary(accountLanguageCode).id }], "training-lists");
      return;
    }
    if (pathname.endsWith("/rpc/get_available_dictionary_sources") ||
        pathname.endsWith("/rpc/get_training_dictionary_sources_v1")) {
      await fulfillJson(route, [], "dictionary-sources");
      return;
    }
    if (pathname.endsWith("/rpc/get_training_filter_sources")) {
      await fulfillJson(route, [], "filter-sources");
      return;
    }
    if (pathname.endsWith("/rpc/get_active_training_scope")) {
      activeScopeRequests.push({ ...body });
      await wait(options.activeScopeDelayMs ?? options.bootstrapReadDelayMs ?? 0);
      await fulfillJson(
        route,
        {
          language_code: accountLanguageCode,
          active_list_id: "list-attribution",
          active_list_type: "curated",
          active_scenario: "understanding",
          card_filter: "both",
          modes_enabled: ["word-to-definition"],
          new_review_ratio: 2,
          has_saved_scope: true,
          is_valid: true,
        },
        "active-scope",
      );
      return;
    }
    if (pathname.endsWith("/rpc/update_active_training_scope")) {
      await fulfillJson(
        route,
        {
          language_code: accountLanguageCode,
          active_list_id: body.p_list_id ?? "list-attribution",
          active_list_type: body.p_list_type ?? "curated",
          active_scenario: body.p_active_scenario ?? "understanding",
          card_filter: body.p_card_filter ?? "both",
          modes_enabled: body.p_modes_enabled ?? ["word-to-definition"],
          new_review_ratio: body.p_new_review_ratio ?? 2,
          has_saved_scope: true,
          is_valid: true,
        },
        "update-scope",
      );
      return;
    }
    if (pathname.endsWith("/rpc/get_active_word_list")) {
      await fulfillJson(
        route,
        { active_list_id: "list-attribution", active_list_type: "curated" },
        "active-list",
      );
      return;
    }
    if (pathname.endsWith("/rpc/get_word_list_summary")) {
      await wait(options.listSummaryDelayMs ?? 0);
      await fulfillJson(route, wordListSummary(accountLanguageCode), "list-summary");
      return;
    }
    if (pathname.endsWith("/rpc/get_detailed_training_stats")) {
      statsRequests.push({ ...body });
      requestTimes.stats.push(Date.now());
      await wait(options.statsDelayMs ?? 0);
      await fulfillJson(
        route,
        visualFixture
          ? visualFixture.stats
          : {
              newWordsToday: 0,
              newCardsToday: 0,
              learningStartedToday: 0,
              graduatedNewWordsToday: 0,
              dailyNewLimit: 30,
              reviewWordsDone: 0,
              reviewCardsDone: 0,
              reviewWordsDue: 20,
              reviewCardsDue: 20,
              totalWordsLearned: 0,
              totalWordsInList: entries.length,
            },
        "stats",
      );
      return;
    }
    if (pathname.endsWith("/rpc/get_user_card_state")) {
      await fulfillJson(
        route,
        {
          click_count: 0,
          last_seen_at: null,
          last_reviewed_at: new Date(0).toISOString(),
          next_review_at: null,
          hidden: false,
          frozen_until: null,
          fsrs_stability: 1,
          fsrs_difficulty: 5,
          fsrs_reps: 1,
          fsrs_lapses: 0,
          fsrs_last_grade: 1,
          fsrs_last_interval: 0,
          in_learning: true,
          learning_due_at: null,
        },
        "card-state",
      );
      return;
    }
    if (
      pathname.endsWith("/rpc/record_card_view") ||
      pathname.endsWith("/rpc/handle_card_review")
    ) {
      await fulfillJson(route, { ok: true }, "legacy-action");
      return;
    }
    if (pathname.endsWith("/rpc/save_onboarding_preferences_v1")) {
      if (typeof body.p_language === "string" && (!body.p_language_if_unset || !accountPreferences.onboardingLanguage)) {
        accountPreferences.onboardingLanguage = body.p_language;
      }
      if (typeof body.p_completed === "boolean") accountPreferences.onboardingCompleted = body.p_completed;
      await fulfillJson(route, accountPreferences.onboardingLanguage ?? null, "onboarding-preferences");
      return;
    }
    if (pathname.endsWith("/user_settings")) {
      if (method === "PATCH" && body.preferences?.trainingShortcuts) {
        const previous = url.searchParams.get("preferences");
        if (previous !== `eq.${JSON.stringify(accountPreferences)}`) {
          await fulfillJson(route, null, "settings-conflict");
          return;
        }
        Object.assign(accountPreferences, body.preferences);
        await fulfillJson(route, { user_id: userSession.id }, "settings");
        return;
      }
      await fulfillJson(
        route,
        method === "GET" || method === "HEAD"
          ? visualFixture
            ? { ...visualFixture.settings, ...options.settingsOverrides,
                preferences: accountPreferences,
              }
            : {
                ...learningPreferences(accountLanguageCode),
                theme_preference: "system",
                translation_lang: "ru",
                preferences: accountPreferences,
              }
          : [],
        "settings",
        method === "GET" || method === "HEAD" ? 200 : 201,
      );
      return;
    }
    if (pathname.endsWith("/word_lists")) {
      await fulfillJson(route, [wordListSummary(accountLanguageCode)], "word-lists");
      return;
    }
    if (pathname.endsWith("/word_list_items")) {
      await fulfillJson(
        route,
        entries.map((entry, index) => ({ rank: index + 1, word_id: entry.id, word_entries: entry })),
        "word-list-items",
      );
      return;
    }
    if (pathname.endsWith("/user_word_status") || pathname.endsWith("/user_events")) {
      await fulfillJson(route, [], "user-state", method === "GET" ? 200 : 201);
      return;
    }
    await fulfillJson(route, { error: "Not mocked by attribution harness" }, "missing", 404);
  });

  // Install after broad routes so fake credentials never reach the real ACK API.
  const currentCards = await installCurrentTrainingCardFixture(page, {
    sessionId: fixtureSessionId,
    lookaheadMember: options.oneAhead
      ? offset => sessionMembers.filter(member => !consumedSessionEntryIds.has(member.id) &&
        !unavailableSessionEntryIds.has(member.id))[offset]?.id
      : undefined,
    resolveGroup: entryId => {
      const entry = entries.find(candidate => candidate.id === entryId);
      if (!entry) return undefined;
      const group = collectionEntry ? buildLookupGroup(entry, false) : visualFixture ? visualFixture.lookupGroups[entry.id]!
        : buildLookupGroup(entry, entries.indexOf(entry) < 3, invalidEntryIds.has(entry.id));
      return options.transformLookupGroup?.(group) ?? group;
    },
  });

  if (options.deferNavigation) {
    // The caller controls auth refresh and navigation after all routes are installed.
  } else if (options.devTestLogin) {
    await page.goto("/dev/test-login?redirectTo=/");
    await page.waitForURL((url) => url.pathname === "/");
  } else {
    await installSupabaseSession(page, buildFakeSupabaseSession(userSession));
    await page.goto("/");
  }
  return {
    requests: {
      scheduler: schedulerRequests,
      sessionPlans: sessionPlanRequests,
      sessionStarts: sessionStartRequests,
      session: sessionRequests,
      activeScope: activeScopeRequests,
      progressActions: progressActionRequests,
      knownChoices: knownChoiceRequests,
      progressActionReconciliations: progressActionReconciliationRequests,
      projectionLookups: projectionLookupRequests,
      currentCards,
      requestTimes,
      unavailable: unavailableSessionRequests,
      stats: statsRequests,
      scenarios: scenarioRequests,
    },
    beginMeasuredTransitions() {
      lifecycleScenariosEnabled = true;
    },
  };
}

export async function installTrainingAttributionCollector(page: Page) {
  await page.addInitScript(() => {
    const capture = {
      timings: [] as TrainingTimingEvent[],
      visibleStates: [] as VisibleStateObservation[],
    };
    const pushBounded = <T,>(items: T[], item: T, max: number) => {
      items.push(item);
      if (items.length > max) items.splice(0, items.length - max);
    };
    const safeText = (value: string) => value.replace(/\s+/g, " ").trim().slice(0, 120);
    const lastVisibleStateByKind = new Map<string, string>();
    const sampleVisibleState = () => {
      const visible = (element: Element) => {
        const style = window.getComputedStyle(element as HTMLElement);
        return style.display !== "none" && style.visibility !== "hidden";
      };
      const loadingTexts = Array.from(
        document.querySelectorAll('p, [role="status"], [data-testid="training-v2-loading"]'),
      )
        .filter(visible)
        .map((element) => safeText(element.textContent ?? ""))
        .filter((text) => /laden|loading|woorden laden|загрузка/i.test(text));
      const readyTexts = Array.from(document.querySelectorAll("button"))
        .filter((element) => visible(element) && !(element as HTMLButtonElement).disabled)
        .map((element) => safeText(element.textContent ?? ""))
        .filter((text) =>
          /Antwoord Tonen|Показать ответ|Begin met leren|Учить|Goed|Хорошо|Moeilijk|Трудно|Makkelijk|Легко|Opnieuw|Снова/.test(
            text,
          ),
        );
      for (const [kind, texts] of [
        ["loading-state", loadingTexts],
        ["ready-control", readyTexts],
      ] as const) {
        const text = texts.join(" | ");
        if (lastVisibleStateByKind.get(kind) === text) continue;
        lastVisibleStateByKind.set(kind, text);
        pushBounded(
          capture.visibleStates,
          { atMs: Number(performance.now().toFixed(1)), kind, text: text || "(hidden)" },
          4_096,
        );
      }
    };
    window.addEventListener("2000nl:training-transition-timing", (event) => {
      const detail = (event as CustomEvent<Omit<TrainingTimingEvent, "observedAtMs">>).detail;
      pushBounded(
        capture.timings,
        { ...detail, observedAtMs: Number(performance.now().toFixed(1)) },
        2_048,
      );
    });
    const observer = new MutationObserver(sampleVisibleState);
    observer.observe(document, { attributes: true, childList: true, subtree: true });
    window.addEventListener("DOMContentLoaded", sampleVisibleState);
    const sampler = window.setInterval(sampleVisibleState, 5);
    window.setTimeout(() => window.clearInterval(sampler), 2_000);
    Object.defineProperty(window, "__trainingAttributionCapture", {
      value: capture,
      configurable: false,
      enumerable: false,
      writable: false,
    });
  });
}

export async function readTrainingAttributionCapture(
  page: Page,
): Promise<TrainingAttributionCapture> {
  return page.evaluate(() => {
    const capture = (
      window as typeof window & { __trainingAttributionCapture: TrainingAttributionCapture }
    ).__trainingAttributionCapture;
    return JSON.parse(JSON.stringify(capture)) as TrainingAttributionCapture;
  });
}

export function buildTrainingAttributionProfileReport(
  profile: { name: string; width: number; height: number },
  capture: TrainingAttributionCapture,
  scenarioRequestCount = 0,
): TrainingAttributionProfileReport {
  const completed = capture.timings.filter(
    (event) => event.stage === "transition.total" && event.outcome.endsWith("-ready"),
  );
  const acceptedCompleted = completed.filter(
    (event) =>
      event.outcome === "learn-ready" || event.outcome === "review-ready",
  );
  const completedIds = [
    ...new Set(acceptedCompleted.map((event) => event.transitionId)),
  ];
  const continueCompleted = completed.filter(
    (event) => event.outcome === "continue-ready",
  );
  const initialContinueEvent = continueCompleted.at(-1) ?? null;
  const initialContinueStart = initialContinueEvent
    ? capture.timings.find(
        (event) =>
          event.transitionId === initialContinueEvent.transitionId &&
          event.stage === "transition.start" &&
          event.outcome === "continue",
      )
    : null;
  const initialContinue =
    initialContinueEvent && initialContinueStart
      ? {
          transitionId: initialContinueEvent.transitionId,
          durationMs: initialContinueEvent.durationMs,
          visibleStates: capture.visibleStates.filter(
            (state) =>
              state.atMs >= initialContinueStart.observedAtMs &&
              state.atMs <= initialContinueEvent.observedAtMs + 50,
          ),
        }
      : null;
  const prefetchByTransition = completedIds.map((transitionId) => ({
    transitionId,
    outcomes: capture.timings
      .filter(
        (event) =>
          event.transitionId === transitionId &&
          (event.stage === "next-card.prefetch" ||
            event.stage === "next-card.preparation"),
      )
      .map((event) =>
        event.stage === "next-card.preparation"
          ? `preparation-${event.outcome}`
          : event.outcome,
      ),
  }));
  const allPrefetchOutcomes = prefetchByTransition.flatMap(
    (transition) => transition.outcomes,
  );
  const prefetchLifecycleCoverage = {
    hit: allPrefetchOutcomes.some((outcome) => outcome.startsWith("accepted-hit")),
    miss: allPrefetchOutcomes.includes("accepted-miss"),
    cancel:
      allPrefetchOutcomes.includes("cancelled") ||
      allPrefetchOutcomes.includes("preparation-cancelled"),
    fallback: allPrefetchOutcomes.includes("fallback"),
  };
  const requiredSurfaces = {
    auth: hasStage(capture, "auth.session"),
    preferences: hasStage(capture, "training.preferences"),
    hydration: hasStage(capture, "training.active-scope-hydration"),
    scenarios: hasStage(capture, "training.scenarios"),
    scheduler: hasStage(capture, "next-card.selection"),
    prefetch: hasStage(capture, "next-card.prefetch"),
    lookup: hasStage(capture, "next-card.lookup"),
    translation: capture.timings.some((event) => event.stage.startsWith("translation.")),
    audio: capture.timings.some((event) => event.stage.startsWith("audio.")),
    preparation: hasStage(capture, "preparation.total"),
    actionRequest: hasStage(capture, "review.mutation.request"),
    actionAggregate: hasStage(capture, "review.mutation"),
    network: hasStage(capture, "network.transfer"),
    render: hasStage(capture, "card.render"),
    endToEnd: completedIds.length >= TRAINING_ATTRIBUTION_TRANSITIONS,
    initialContinue: Boolean(initialContinue),
    prefetchPerAcceptedTransition: prefetchByTransition.every(
      (transition) =>
        transition.outcomes.some(
          (outcome) =>
            outcome.startsWith("accepted-hit") || outcome === "accepted-miss",
        ),
    ),
    prefetchHit: prefetchLifecycleCoverage.hit,
    prefetchMiss: prefetchLifecycleCoverage.miss,
    prefetchCancel: prefetchLifecycleCoverage.cancel,
    prefetchFallback: prefetchLifecycleCoverage.fallback,
    lookupCorrelation: hasCorrelatedStage(capture, "next-card.lookup"),
    audioCorrelation: capture.timings.some(
      (event) =>
        event.stage.startsWith("audio.") &&
        Boolean(event.requestId && event.serverTiming),
    ),
    actionCorrelation: hasCorrelatedStage(
      capture,
      "review.mutation.request",
    ),
  };
  const missingRequiredSurfaces = Object.entries(requiredSurfaces)
    .filter(([, present]) => !present)
    .map(([surface]) => surface);
  const stageDurations = new Map<string, number[]>();
  for (const event of capture.timings) {
    const values = stageDurations.get(event.stage) ?? [];
    values.push(event.durationMs);
    stageDurations.set(event.stage, values);
  }
  const overThreshold: TrainingAttributionProfileReport["overThreshold"] = [];
  const unclassifiedOverThreshold: TrainingTimingEvent[] = [];
  for (const event of capture.timings.filter(
    (candidate) => candidate.durationMs >= TRAINING_ATTRIBUTION_THRESHOLD_MS,
  )) {
    const category = classifyTrainingStage(event.stage);
    if (!category) {
      unclassifiedOverThreshold.push(event);
      continue;
    }
    const causalAttribution =
      event.stage === "transition.total"
        ? buildCausalAttribution(event, capture.timings)
        : null;
    overThreshold.push({
      ...event,
      category: causalAttribution?.criticalPath[0]?.category ?? category,
      componentStages: [
        ...new Set(
          capture.timings
            .filter(
              (candidate) =>
                candidate.transitionId === event.transitionId &&
                candidate.stage !== "transition.total",
            )
            .map((candidate) => candidate.stage),
        ),
      ],
      causalAttribution,
    });
  }
  const auth =
    capture.timings.find((event) => event.stage === "auth.session") ?? null;
  const independent = [
    "training.preferences",
    "training.active-scope-hydration",
    "training.scenarios",
  ].flatMap((stage) => {
    const event = capture.timings.find((candidate) => candidate.stage === stage);
    return event ? [event] : [];
  });
  const overlapMs = independent.length === 3
    ? Math.max(
        0,
        Math.min(...independent.map((event) => event.monotonicEndedAtMs)) -
          Math.max(...independent.map((event) => event.monotonicStartedAtMs)),
      )
    : 0;
  const preferences = independent.find((event) => event.stage === "training.preferences");
  const scope = independent.find((event) => event.stage === "training.active-scope-hydration");
  const scenarios = independent.find((event) => event.stage === "training.scenarios");
  const scopeScenariosOverlapMs = scope && scenarios
    ? Math.max(0, Math.min(scope.monotonicEndedAtMs, scenarios.monotonicEndedAtMs) -
        Math.max(scope.monotonicStartedAtMs, scenarios.monotonicStartedAtMs))
    : 0;

  return {
    profile,
    acceptedTransitions: completedIds.length,
    completedSessions: capture.timings.filter((event) =>
      event.stage === "transition.total" &&
      (event.outcome === "learn-session-complete" || event.outcome === "review-session-complete")
    ).length,
    actionPaths: {
      learn: acceptedCompleted.filter((event) => event.outcome === "learn-ready").length,
      review: acceptedCompleted.filter((event) => event.outcome === "review-ready").length,
    },
    acceptedTransitionSummary: summarizeDurations(
      acceptedCompleted.map((event) => event.durationMs),
    ),
    initialContinue,
    prefetchByTransition,
    prefetchLifecycleCoverage,
    timingEventCount: capture.timings.length,
    transitionIds: completedIds,
    requestIds: [
      ...new Set(capture.timings.flatMap((event) => (event.requestId ? [event.requestId] : []))),
    ],
    visibleStates: capture.visibleStates,
    requiredSurfaces,
    missingRequiredSurfaces,
    summary: Object.fromEntries(
      [...stageDurations].map(([stage, values]) => [stage, summarizeDurations(values)]),
    ),
    overThreshold,
    unclassifiedOverThreshold,
    scenarioRequestCount,
    bootstrapReads: {
      contract: "auth-preferences-before-training-scope-and-scenarios",
      auth,
      independent,
      overlapMs,
      overlapProven: independent.length === 3 && overlapMs > 0,
      authBeforePreferences: Boolean(auth && preferences &&
        auth.monotonicEndedAtMs <= preferences.monotonicStartedAtMs),
      preferencesBeforeScope: Boolean(preferences && scope &&
        preferences.monotonicEndedAtMs <= scope.monotonicStartedAtMs),
      preferencesBeforeScenarios: Boolean(preferences && scenarios &&
        preferences.monotonicEndedAtMs <= scenarios.monotonicStartedAtMs),
      scopeScenariosOverlapMs,
      scopeScenariosOverlapProven: scopeScenariosOverlapMs > 0,
    },
  };
}

function buildCausalAttribution(
  total: TrainingTimingEvent,
  timings: TrainingTimingEvent[],
): NonNullable<
  TrainingAttributionProfileReport["overThreshold"][number]["causalAttribution"]
> {
  const transitionStart = total.monotonicStartedAtMs;
  const transitionEnd = total.monotonicEndedAtMs;
  const components = timings.filter(
    (event) =>
      event.transitionId === total.transitionId &&
      event.stage !== "transition.start" &&
      event.stage !== "transition.total" &&
      event.monotonicEndedAtMs >= transitionStart &&
      event.monotonicStartedAtMs <= transitionEnd,
  );
  const observedCategoryDurations: Partial<
    Record<TrainingAttributionCategory, number>
  > = {};
  const categorizedIntervals = new Map<
    TrainingAttributionCategory,
    Array<{ start: number; end: number }>
  >();
  for (const component of components) {
    const category = classifyTrainingStage(component.stage);
    if (!category || category === "end-to-end") continue;
    const interval = clipInterval(component, transitionStart, transitionEnd);
    if (!interval) continue;
    const intervals = categorizedIntervals.get(category) ?? [];
    intervals.push(interval);
    categorizedIntervals.set(category, intervals);
  }
  for (const [category, intervals] of categorizedIntervals) {
    observedCategoryDurations[category] = unionDuration(intervals);
  }
  const criticalStages = [
    "training.scope-commit",
    "training.session-start",
    "review.mutation",
    "next-card.selection",
    "preparation.total",
    "card.render",
  ];
  const stagePriority = new Map(
    criticalStages.map((stage, index) => [stage, index]),
  );
  const candidates = components
    .filter((event) => stagePriority.has(event.stage))
    .flatMap((event) => {
      const interval = clipInterval(event, transitionStart, transitionEnd);
      const category = classifyTrainingStage(event.stage);
      return interval && category ? [{ event, category, ...interval }] : [];
    })
    .sort(
      (left, right) =>
        left.start - right.start ||
        (stagePriority.get(left.event.stage) ?? 0) -
          (stagePriority.get(right.event.stage) ?? 0) ||
        left.end - right.end,
    );
  let claimedUntil = transitionStart;
  const criticalPath = candidates.flatMap(({ event, category, start, end }) => {
    const attributedStart = Math.max(start, claimedUntil);
    if (end <= attributedStart) return [];
    claimedUntil = end;
    return [
      {
        category,
        stage: event.stage,
        durationMs: Number((end - attributedStart).toFixed(1)),
        monotonicStartedAtMs: attributedStart,
        monotonicEndedAtMs: end,
      },
    ];
  });
  const criticalPathDurationMs = Number(
    criticalPath
      .reduce((sum, contributor) => sum + contributor.durationMs, 0)
      .toFixed(1),
  );
  return {
    rule:
      "Clip same-transition component intervals to the monotonic transition.total window. Build the critical path from aggregate mutation, scheduler selection, preparation, and render intervals in start-time/stage-priority order, attributing only each interval's portion after the previously claimed end so overlaps are never summed. Category evidence is the per-category interval union and may overlap other categories; it is diagnostic evidence, not an additive path.",
    causalCategories: Object.keys(
      observedCategoryDurations,
    ) as TrainingAttributionCategory[],
    observedCategoryDurations,
    criticalPath,
    criticalPathDurationMs,
    residualMs: Number(
      Math.max(0, total.durationMs - criticalPathDurationMs).toFixed(1),
    ),
  };
}

function clipInterval(
  event: Pick<
    TrainingTimingEvent,
    "monotonicStartedAtMs" | "monotonicEndedAtMs"
  >,
  windowStart: number,
  windowEnd: number,
) {
  const start = Math.max(windowStart, event.monotonicStartedAtMs);
  const end = Math.min(windowEnd, event.monotonicEndedAtMs);
  return end > start ? { start, end } : null;
}

function unionDuration(intervals: Array<{ start: number; end: number }>) {
  const ordered = [...intervals].sort(
    (left, right) => left.start - right.start || left.end - right.end,
  );
  let total = 0;
  let currentStart: number | null = null;
  let currentEnd: number | null = null;
  for (const interval of ordered) {
    if (currentStart === null || currentEnd === null) {
      currentStart = interval.start;
      currentEnd = interval.end;
      continue;
    }
    if (interval.start <= currentEnd) {
      currentEnd = Math.max(currentEnd, interval.end);
      continue;
    }
    total += currentEnd - currentStart;
    currentStart = interval.start;
    currentEnd = interval.end;
  }
  if (currentStart !== null && currentEnd !== null) {
    total += currentEnd - currentStart;
  }
  return Number(total.toFixed(1));
}

function buildSchedulerEntry(entry: FixtureEntry, mode: "word-to-definition" | "definition-to-word" = "word-to-definition") {
  return {
    ...entry,
    mode,
    is_nt2_2000: true,
    meanings_count: 1,
    stats: {
      source: entry.id === entries[0]?.id ? "new" : "review",
      mode,
      interval: null,
      stability: null,
      new_today: 0,
      daily_new_limit: 30,
      new_pool_size: entries.length,
      learning_due_count: entries.length,
      review_pool_size: entries.length,
      next_review: null,
    },
  };
}

function buildLookupGroup(
  entry: FixtureEntry,
  learn: boolean,
  invalid = false,
): PlatformHeadwordGroupV2 {
  const target = {
    kind: "sense-card" as const,
    entryId: entry.id,
    cardTypeId: "word-to-definition" as const,
    stateRevision: `state-${entry.id}`,
  };
  const reviewCapabilities = (["fail", "hard", "success", "easy"] as const).map(
    (reviewResult) => ({
      actionId: "review-card" as const,
      elementId: `sense-card.review.${reviewResult}`,
      messageKey: `senseCard.review.${reviewResult}`,
      target,
      reviewResult,
    }),
  );
  const capabilities: PlatformSenseCardCapabilityV2[] = learn
    ? [
        {
          actionId: "start-learning" as const,
          elementId: "sense-card.learning.start",
          messageKey: "senseCard.learning.start",
          target,
        },
      ]
    : reviewCapabilities;
  return {
    headwordGroupId: `group-${entry.id}`,
    dictionary: {
      dictionaryId: "fixture-dictionary",
      sourceLanguageCode: "nl",
      displayName: "Attribution dictionary",
      messageKey: "dictionary.source",
    },
    header: {
      text: invalid ? "" : entry.headword,
      article: entry.gender,
      partOfSpeech: {
        termId: "part-of-speech:substantief",
        messageKey: "partOfSpeech.source",
        sourceValue: entry.part_of_speech,
      },
      audio: {
        audioId: `audio-${entry.id}`,
        actionId: "play-audio",
        contentLanguageCode: "nl",
      },
    },
    senseCount: 1,
    entryCount: 1,
    indicators: [],
    entries: [
      {
        kind: "sense-card",
        sourceVersion: 1,
        entryId: entry.id,
        meaningOrdinal: 1,
        partOfSpeech: {
          termId: "part-of-speech:substantief",
          messageKey: "partOfSpeech.source",
          sourceValue: entry.part_of_speech,
        },
        card: learn
          ? null
          : {
              cardTypeId: "word-to-definition",
              scheduler: { phase: "learning", repeatCount: 3 },
              knownMark: null,
              stateRevision: `state-${entry.id}`,
            },
        contentRevision: `content-${entry.id}`,
        reportContentRevision: null,
        summaryContentNodeId: `definition-${entry.id}`,
        contentNodes: [
          {
            contentNodeId: `definition-${entry.id}`,
            parentContentNodeId: null,
            kind: "definition",
            order: 0,
            text: entry.raw.meanings[0]!.definition,
            sourceTextFingerprint: `fingerprint-${entry.id}`,
            translations: [],
          },
        ],
        translation: {
          translationId: `translation-${entry.id}`,
          entryId: entry.id,
          targetLanguageCode: "ru",
          status: "ready",
          text: `перевод ${entry.headword}`,
          sourceContentFingerprint: `content-${entry.id}`,
          translationPolicyVersion: "attribution-fixture-v1",
          isFresh: true,
        },
        capabilities,
      },
    ],
  };
}

function learningPreferences(languageCode = "nl") {
  return {
    training_mode: "word-to-definition",
    modes_enabled: ["word-to-definition"],
    card_filter: "both",
    language_code: languageCode,
    new_review_ratio: 2,
    active_scenario: "understanding",
  };
}

function wordListSummary(languageCode = "nl") {
  return {
    id: "list-attribution",
    slug: "attribution-list",
    name: "Attribution list",
    language_code: languageCode,
    primary_language_code: languageCode,
    is_primary: true,
    word_list_items: [{ count: fixtureEntries.length }],
  };
}

function hasStage(capture: TrainingAttributionCapture, stage: string) {
  return capture.timings.some((event) => event.stage === stage);
}

function hasCorrelatedStage(
  capture: TrainingAttributionCapture,
  stage: string,
) {
  return capture.timings.some(
    (event) =>
      event.stage === stage && Boolean(event.requestId && event.serverTiming),
  );
}

function summarizeDurations(values: number[]): DurationSummary {
  const sorted = [...values].sort((left, right) => left - right);
  const percentile = (fraction: number) =>
    sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] ?? 0;
  return {
    count: sorted.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    max: sorted.at(-1) ?? 0,
  };
}

function classifyTrainingStage(stage: string): TrainingAttributionCategory | null {
  if (stage === "auth.session") return "auth";
  if (stage === "training.scope-commit" || stage === "training.session-start") return "mutation";
  if (stage.startsWith("training.")) return "hydration";
  if (
    stage === "next-card.selection" ||
    stage === "next-card.prefetch" ||
    stage === "next-card.preparation"
  ) {
    return "selection/scheduler";
  }
  if (stage === "next-card.lookup") return "lookup";
  if (
    stage.startsWith("translation.") ||
    stage.startsWith("audio.") ||
    stage === "preparation.total"
  ) {
    return "translation/audio preparation";
  }
  if (stage.startsWith("review.")) return "mutation";
  if (stage === "network.transfer") return "network";
  if (stage === "card.render") return "render";
  if (stage === "transition.total") return "end-to-end";
  return null;
}

function wait(durationMs: number) {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}
