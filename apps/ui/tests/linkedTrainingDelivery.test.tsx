import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TrainingSenseCardV2Session } from "@/components/training/v2/TrainingSenseCardV2Session";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import { buildPlatformV2TrainingActionRequest } from "@/lib/platform/platformV2TrainingActionClient";
import { deliverPendingTrainingGrade, persistTrainingGrade, readPendingTrainingGrade } from "@/lib/training/trainingGradeOutbox";
import { singleSenseEntry, singleSenseGroup } from "./platformV2TrainingFixture";

vi.mock("@/lib/platform/platformV2Http", () => ({ platformV2AuthenticatedJsonHeaders: async () => ({}) }));

const userId = "test-user";
const sessionId = "linked-training";
const entryId = singleSenseEntry.entryId;
const alternateId = "alternate";
const modes = ["word-to-definition", "definition-to-word"] as const;
type Mode = typeof modes[number];

function lookup(cardTypeId: Mode, displayedEntryId: string) {
  const entry = {
    ...singleSenseEntry, sourceVersion: 1,
    card: { ...singleSenseEntry.card!, cardTypeId },
    capabilities: singleSenseEntry.capabilities.map(action =>
      action.actionId === "review-card" || action.actionId === "mark-known"
        ? { ...action, target: { ...action.target, cardTypeId, displayedEntryId } } : action),
    trainingPresentation: displayedEntryId === entryId ? undefined : {
      entryId: alternateId, sourceVersion: 2, dictionaryId: "secondary", dictionaryName: "Secondary",
      contentNodes: singleSenseEntry.contentNodes.map(node => ({ ...node, text: "Alternate " + node.kind, translations: [] })),
    },
  };
  const group = { ...singleSenseGroup, header: { ...singleSenseGroup.header, audio: undefined }, entries: [entry] };
  return { state: "ready" as const, group, entry };
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AUTHOR_ENTRY_ARCHIVE_ENABLED", "true");
  vi.stubGlobal("navigator", {
    locks: { request: async (_key: string, ...args: unknown[]) => (args.at(-1) as (lock: object) => unknown)({}) },
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

for (const mode of modes) {
  test.each([
    "direct", "queued", "interrupted refresh", "queued revoked", "revoked", "revoked offline",
    "revoked late", "access denied", "action unavailable", "entry missing", "turn consumed",
  ] as const)("%s after promotion in " + mode, async path => {
    const queued = path === "queued" || path === "queued revoked";
    const revoked = path !== "direct" && path !== "queued" && path !== "interrupted refresh";
    let finishLateRead!: (value: Response) => void;
    const prepared = lookup(mode, alternateId);
    const permit = { permitId: crypto.randomUUID(), expiresAt: new Date(Date.now() + 60_000).toISOString(), runGeneration: 1 };
    const acknowledged = vi.fn();
    const accepted = vi.fn();
    const retrySelection = vi.fn();
    const reads: unknown[] = [];
    const submissions: unknown[] = [];
    let interrupted = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (body.operation === "promote-next" || body.operation === "acknowledge") return Response.json(permit);
      if (url === "/api/platform/v2/lookup" || body.operation === "read") {
        reads.push(body);
        if (path === "interrupted refresh" && body.operation === "read" && !interrupted) {
          interrupted = true;
          return new Promise<Response>((_, reject) => {
            init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
          });
        }
        if (path === "revoked late" && reads.length === 2) {
          return new Promise<Response>(resolve => { finishLateRead = resolve; });
        }
        if (path === "revoked offline" && reads.length === 2) {
          return Response.json({ error: "service_unavailable" }, { status: 503 });
        }
        const current = revoked && submissions.length ? lookup(mode, entryId) : prepared;
        return Response.json({
          contractVersion: "platform-lookup-v2", query: "hand", request: { ...body, intent: "training-review" }, groups: [current.group],
          page: { selectedTierComplete: true, nextGroupCursor: null },
        });
      }
      if (url === "/api/platform/v2/actions") {
        submissions.push(body);
        if (revoked && submissions.length === 1) {
          if (path === "turn consumed") return Response.json({ error: "training_session_member_not_available" }, { status: 409 });
          if (path === "entry missing") return Response.json({ error: "entry_not_found" }, { status: 404 });
          if (path === "access denied") return Response.json({ error: "entry_not_accessible" }, { status: 403 });
          const error = path === "action unavailable" ? "action_not_available" : "state_conflict";
          return Response.json({ error }, { status: 409 });
        }
        return Response.json({ contractVersion: "platform-action-v2", accepted: true, clientEventId: body.clientEventId });
      }
      throw new Error("Unexpected request " + url);
    }));
    const view = (promoted: boolean, active = true) => <TrainingSenseCardV2Session presentationActive={active}
      cacheOwnerId={userId} trainingSessionId={sessionId} presentationIdentity="turn" mode={mode}
      word={{ id: entryId, headword: "hand", raw: {}, isFirstEncounter: false, mode }}
      contentLanguageCode="nl" translationTargetLanguageCode={null} interfaceLanguage="en"
      sessionFooter={{ language: "nl", cardFilter: "both", onCardFilterChange: vi.fn(), onLanguageChange: vi.fn(),
        stats: { newWordsToday: 0, newCardsToday: 0, learningStartedToday: 0, graduatedNewWordsToday: 0,
          dailyNewLimit: 10, reviewWordsDone: 0, reviewCardsDone: 0, reviewWordsDue: 0, reviewCardsDue: 0,
          totalWordsLearned: 0, totalWordsInList: 0 } }}
      reservedPresentation={{ userId, sessionId, lookup: prepared, cardTypeId: mode,
        permit, acknowledged: promoted, retryDelivery: vi.fn(), waitingForPreviousGrade: false }}
      onReservedCardAcknowledged={acknowledged} onProgressActionAccepted={accepted}
      onRetryAlternative={path === "turn consumed" ? retrySelection : undefined}
      onQueueProgressAction={queued ? async (action, transitionId) => {
        const request = buildPlatformV2TrainingActionRequest(action, crypto.randomUUID(), sessionId);
        return await persistTrainingGrade(userId, { request, transitionId }) === "saved";
      } : undefined} />;
    const mounted = render(view(false));
    await waitFor(() => expect(acknowledged).toHaveBeenCalledWith(permit.permitId));
    await act(async () => mounted.rerender(view(true)));
    expect(reads).toEqual([expect.objectContaining({ cardTypeId: mode, supportsTrainingPresentation: true })]);
    if (path === "interrupted refresh") {
      // Leave the pane while the foreground access check is hiding the alternate.
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(interrupted).toBe(true);
      expect(screen.queryByText("Alternate definition")).toBeNull();
      await act(async () => mounted.rerender(view(true, false)));
      await act(async () => mounted.rerender(view(true, true)));
      await waitFor(() => expect(reads.length).toBeGreaterThan(2));
    }
    fireEvent.click(await screen.findByRole("button", { name: "Show answer" }));
    expect(await screen.findByText("Alternate definition")).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: "Good" }));
    if (queued) {
      await waitFor(() => expect(readPendingTrainingGrade(userId)).not.toBeNull());
      expect(submissions).toHaveLength(0);
      const pending = readPendingTrainingGrade(userId)!;
      const settle = vi.fn();
      await deliverPendingTrainingGrade(userId, settle);
      expect(settle).toHaveBeenCalledExactlyOnceWith(revoked
        ? { kind: "rejected", code: "state_conflict", grade: pending }
        : { kind: "accepted", grade: pending });
      expect(submissions).toEqual([pending.request]);
      expect(readPendingTrainingGrade(userId)).toBeNull();
    }
    await waitFor(() => expect(submissions).toHaveLength(1));
    expect(submissions[0]).toMatchObject({ actionId: "review-card", trainingSessionId: sessionId,
      target: { entryId, cardTypeId: mode, displayedEntryId: alternateId } });
    if (queued) {
      expect(accepted).not.toHaveBeenCalled();
      return;
    }
    if (path === "turn consumed") {
      await screen.findByTestId("training-v2-failure");
      expect(screen.queryByText("Alternate definition")).toBeNull();
      expect(screen.queryByRole("button", { name: "Good" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: platformV2Message("en", "senseCard.training.retry") }));
      expect(retrySelection).toHaveBeenCalledOnce();
      expect(accepted).not.toHaveBeenCalled();
      expect(submissions).toHaveLength(1);
      expect(reads).toHaveLength(1);
      return;
    }
    if (revoked) {
      if (path === "revoked late") {
        await waitFor(() => expect(reads).toHaveLength(2));
        expect(screen.queryByText("Alternate definition")).toBeNull();
        await act(async () => mounted.rerender(view(true, false)));
        await act(async () => mounted.rerender(view(true, true)));
        await screen.findByText(singleSenseEntry.contentNodes[0].text);
        await act(async () => finishLateRead(Response.json({}, { status: 503 })));
        expect(screen.queryByRole("alert")).toBeNull();
      }
      if (path === "revoked offline") {
        await screen.findByTestId("training-v2-failure");
        expect(screen.queryByText("Alternate definition")).toBeNull();
        expect(screen.queryByRole("button", { name: "Good" })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: platformV2Message("en", "senseCard.training.retry") }));
      }
      await screen.findByText(singleSenseEntry.contentNodes[0].text);
      expect(screen.queryByText("Alternate definition")).toBeNull();
      expect(reads[1]).toMatchObject({ operation: "read", permitId: permit.permitId, supportsTrainingPresentation: true });
      expect(accepted).not.toHaveBeenCalled();
      expect(submissions).toHaveLength(1);
      fireEvent.click(await screen.findByRole("button", { name: "Good" }));
      await waitFor(() => expect(submissions).toHaveLength(2));
      expect(submissions[1]).toMatchObject({ target: { entryId, cardTypeId: mode, displayedEntryId: entryId } });
    }
    await waitFor(() => expect(accepted).toHaveBeenCalledOnce());
  });
}
