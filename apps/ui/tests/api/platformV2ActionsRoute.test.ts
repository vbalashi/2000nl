import { beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";

const rpc = vi.fn();
const authenticatedRpc = vi.fn();
const trainingSessionId = "00000000-0000-4000-8000-000000000009";
const getUser = vi.fn();
const createClient = vi.fn((_url: string, key: string) =>
  key === "service-key"
    ? { auth: { getUser }, rpc }
    : { auth: { getUser }, rpc: authenticatedRpc },
);

vi.mock("@supabase/supabase-js", async () => {
 const { withSessionAuthorityFactory } = await import("../fixtures/sessionAuthority");
 return { createClient: withSessionAuthorityFactory(createClient) };
});

const request = (body: unknown, extraHeaders: Record<string, string> = {}) =>
  new NextRequest("http://localhost/api/platform/v2/actions", {
    method: "POST",
    headers: {
      authorization: "Bearer user-token",
      "content-type": "application/json",
      origin: "chrome-extension://abc",
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });

const libraryRequest = (body: unknown) =>
  new NextRequest("http://localhost/api/platform/v2/actions/library", {
    method: "POST",
    headers: {
      authorization: "Bearer user-token",
      "content-type": "application/json",
      origin: "chrome-extension://abc",
    },
    body: JSON.stringify(body),
  });

describe("/api/platform/v2/actions", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
    process.env.PLATFORM_API_ALLOWED_ORIGINS = "chrome-extension://abc";
    process.env.PLATFORM_V2_ACTIONS_ENABLED = "1";
    process.env.PLATFORM_V2_IDIOM_EXERCISES_ENABLED = "1";
    delete process.env.PLATFORM_V2_TRANSLATION_EXERCISES_ENABLED;
    delete process.env.PLATFORM_PRINCIPAL_TEST_LOOKUP;
    getUser.mockReset();
    rpc.mockReset();
    authenticatedRpc.mockReset();
    getUser.mockResolvedValue({
      data: { user: { id: "00000000-0000-4000-8000-000000000001" } },
      error: null,
    });
  });

  test("keeps the canonical answer and binds the displayed entry only in training", async () => {
    const { POST } = await import("@/app/api/platform/v2/actions/route");
    const { buildPlatformV2TrainingActionRequest } = await import("@/lib/platform/platformV2TrainingActionClient");
    const entryId = "00000000-0000-4000-8000-000000000003";
    const displayedEntryId = "00000000-0000-4000-8000-000000000004";
    const answer = buildPlatformV2TrainingActionRequest({
      actionId: "review-card", reviewResult: "success", elementId: "review", messageKey: "success",
      target: { kind: "sense-card", entryId, displayedEntryId,
        stateRevision: "00000000-0000-4000-8000-000000000005", cardTypeId: "definition-to-word" },
    }, "00000000-0000-4000-8000-000000000006", trainingSessionId);
    for (const invalid of [
      { ...answer, target: { ...answer.target, displayedEntryId: null } },
      { ...answer, target: { ...answer.target, displayedEntryId: "invalid" } },
    ]) {
      expect((await POST(request(invalid))).status).toBe(400);
    }
    const library = await import("@/app/api/platform/v2/actions/library/route");
    const withoutSession = { ...answer, trainingSessionId: undefined };
    expect((await library.POST(libraryRequest(withoutSession))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ error: { message: "platform_card_state_conflict" } });
    expect((await POST(request(withoutSession))).status).toBe(409);
    expect(rpc).toHaveBeenCalledWith("perform_platform_v2_card_action_as_principal",
      expect.objectContaining({ p_displayed_entry_id: displayedEntryId, p_training_session_id: null }));
    rpc.mockResolvedValueOnce({ error: { message: "platform_card_state_conflict" } });
    const cachedAnswer = {
      ...withoutSession, target: { ...answer.target, displayedEntryId: undefined },
    };
    expect((await POST(request(cachedAnswer))).status).toBe(409);
    expect(rpc).toHaveBeenLastCalledWith("perform_platform_v2_card_action_as_principal",
      expect.objectContaining({ p_entry_id: entryId, p_displayed_entry_id: entryId,
        p_training_session_id: null }));
    rpc.mockResolvedValueOnce({ error: { message: "platform_card_state_conflict" } });
    const res = await POST(request(answer));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "state_conflict" });
    expect(rpc).toHaveBeenCalledWith("perform_platform_v2_card_action_as_principal",
      expect.objectContaining({ p_entry_id: entryId, p_displayed_entry_id: displayedEntryId,
        p_training_session_id: trainingSessionId, p_card_type_id: "definition-to-word" }));
  });

  test("returns a terminal quota conflict without exposing SQL details", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "P0001", message: "daily_exercise_limit_reached", details: "internal context" } });
    const { POST } = await import("@/app/api/platform/v2/actions/route");
    const response = await POST(request({
      actionId: "start-learning",
      clientEventId: "00000000-0000-4000-8000-000000000002",
      target: {
        kind: "sense-card",
        entryId: "00000000-0000-4000-8000-000000000003",
        cardTypeId: "word-to-definition",
        stateRevision: "untracked",
      },
    }));
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "daily_exercise_limit_reached" });
  });

  test("stays fail-closed until the V2 action boundary is enabled", async () => {
    delete process.env.PLATFORM_V2_ACTIONS_ENABLED;
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request({
        actionId: "mark-known",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        target: {
          kind: "sense-card",
          entryId: "00000000-0000-4000-8000-000000000003",
          cardTypeId: "word-to-definition",
          stateRevision: "untracked",
        },
      }),
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "platform_v2_actions_not_enabled",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  test("keeps the cached first-party action route compatible during rollout phase 1", async () => {
    rpc.mockResolvedValueOnce({
      data: {
        status: "accepted",
        actionId: "start-learning",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        card: {
          cardTypeId: "word-to-definition",
          scheduler: { phase: "learning", reviewCount: 2, lastGrade: 1, lastReviewedAt: "2026-10-03T09:00:00Z", learningDueAt: "2026-10-03T10:00:00Z", nextReviewAt: null },
          knownMark: null,
          stateRevision: "00000000-0000-4000-8000-000000000006",
        },
      },
      error: null,
    });
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request({
        actionId: "start-learning",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        target: {
          kind: "sense-card",
          entryId: "00000000-0000-4000-8000-000000000003",
          cardTypeId: "word-to-definition",
          stateRevision: "untracked",
        },
      }),
    );

    expect(response.status).toBe(200);
    expect((await response.clone().json()).card.scheduler).toMatchObject({reviewCount:2,lastGrade:1,learningDueAt:"2026-10-03T10:00:00Z",lastReviewedAt:"2026-10-03T09:00:00Z",nextReviewAt:null});
    expect(rpc).toHaveBeenCalledWith(
      "perform_platform_v2_card_action_as_principal",
      expect.objectContaining({
        p_training_session_id: null,
        p_displayed_entry_id: "00000000-0000-4000-8000-000000000003",
      }),
    );
  });

  test("keeps cached first-party Library Known compatible during rollout phase 1", async () => {
    rpc.mockResolvedValueOnce({
      data: {
        status: "accepted",
        actionId: "mark-known",
        clientEventId: "00000000-0000-4000-8000-000000000012",
        card: {
          cardTypeId: "word-to-definition",
          scheduler: { phase: "not-started" },
          knownMark: {
            markId: "00000000-0000-4000-8000-000000000013",
            revision: "00000000-0000-4000-8000-000000000014",
            markedAt: "2026-09-13T00:00:00.000Z",
          },
          stateRevision: "00000000-0000-4000-8000-000000000015",
        },
      },
      error: null,
    });
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request({
        actionId: "mark-known",
        clientEventId: "00000000-0000-4000-8000-000000000012",
        target: {
          kind: "sense-card",
          entryId: "00000000-0000-4000-8000-000000000003",
          cardTypeId: "word-to-definition",
          stateRevision: "untracked",
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      "perform_platform_v2_card_action_as_principal",
      expect.objectContaining({
        p_training_session_id: null,
        p_displayed_entry_id: "00000000-0000-4000-8000-000000000003",
      }),
    );
  });

  test("routes a first-party Library action through the explicit non-session RPC path", async () => {
    rpc.mockResolvedValueOnce({
      data: {
        status: "accepted",
        actionId: "start-learning",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        card: {
          cardTypeId: "word-to-definition",
          scheduler: { phase: "learning" },
          knownMark: null,
          stateRevision: "00000000-0000-4000-8000-000000000006",
        },
      },
      error: null,
    });
    const { POST } = await import(
      "@/app/api/platform/v2/actions/library/route"
    );

    const response = await POST(
      libraryRequest({
        actionId: "start-learning",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        target: {
          kind: "sense-card",
          entryId: "00000000-0000-4000-8000-000000000003",
          cardTypeId: "word-to-definition",
          stateRevision: "untracked",
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      "perform_platform_v2_card_action_as_principal",
      expect.objectContaining({
        p_auth_kind: "first_party",
        p_training_session_id: null,
      }),
    );
    expect(rpc.mock.calls[0][1]).not.toHaveProperty("p_displayed_entry_id");
  });

  test("accepts Mark Known through the exact revision-checked RPC", async () => {
    rpc.mockResolvedValueOnce({
      data: {
        status: "accepted",
        actionId: "mark-known",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        trainingSessionId: "00000000-0000-4000-8000-000000000007",
        card: {
          cardTypeId: "word-to-definition",
          scheduler: { phase: "not-started" },
          knownMark: {
            markId: "00000000-0000-4000-8000-000000000004",
            revision: "00000000-0000-4000-8000-000000000005",
            markedAt: "2026-07-30T08:00:00.000Z",
          },
          stateRevision: "00000000-0000-4000-8000-000000000006",
        },
      },
      error: null,
    });
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request({
        actionId: "mark-known",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        trainingSessionId: "00000000-0000-4000-8000-000000000007",
        target: {
          kind: "sense-card",
          entryId: "00000000-0000-4000-8000-000000000003",
          cardTypeId: "word-to-definition",
          stateRevision: "untracked",
        },
      }),
    );

    expect(rpc).toHaveBeenCalledWith(
      "perform_platform_v2_card_action_as_principal",
      {
        p_user_id: "00000000-0000-4000-8000-000000000001",
        p_action_id: "mark-known",
        p_entry_id: "00000000-0000-4000-8000-000000000003",
        p_card_type_id: "word-to-definition",
        p_state_revision: "untracked",
        p_active_known_mark_id: null,
        p_known_mark_revision: null,
        p_review_result: null,
        p_client_event_id: "00000000-0000-4000-8000-000000000002",
        p_source_context: null,
        p_auth_kind: "first_party",
        p_connected_client_id: null,
        p_training_session_id: "00000000-0000-4000-8000-000000000007",
      },
    );
    expect(authenticatedRpc).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        contractVersion: "platform-action-v2",
        actionId: "mark-known",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        accepted: true,
        card: expect.objectContaining({
          knownMark: expect.objectContaining({
            markId: "00000000-0000-4000-8000-000000000004",
          }),
        }),
      }),
    );
  });

  test.each(["accepted", "duplicate"])("returns an idiom grade receipt for RPC status %s", async status => {
    rpc.mockResolvedValueOnce({
      data: {
        status,
        actionId: "review-exercise",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        family: "idiom",
        targetId: "00000000-0000-4000-8000-000000000010",
        targetKey: "idiom:entry-1:node-1:direct",
        direction: "direct",
        state: {
          stateRevision: "00000000-0000-4000-8000-000000000011",
          fsrsStability: 2,
          fsrsDifficulty: 5,
          fsrsReps: 1,
          fsrsLapses: 0,
          fsrsLastGrade: 3,
          fsrsLastInterval: 1,
          fsrsTargetRetention: 0.9,
          fsrsParamsVersion: "fsrs-v1",
          fsrsEnabled: true,
          nextReviewAt: "2026-09-14T08:00:00.000Z",
          lastSeenAt: "2026-09-13T08:00:00.000Z",
          lastReviewedAt: "2026-09-13T08:00:00.000Z",
          seenCount: 1,
          successCount: 1,
          lastResult: "success",
          hidden: false,
          frozenUntil: null,
          inLearning: false,
          learningDueAt: null,
        },
      },
      error: null,
    });
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request({
        actionId: "review-exercise",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        trainingSessionId: "00000000-0000-4000-8000-000000000012",
        target: {
          kind: "training-exercise",
          targetId: "00000000-0000-4000-8000-000000000010",
          family: "idiom",
          direction: "direct",
          stateRevision: "untracked",
        },
        reviewResult: "success",
      }),
    );

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      "perform_platform_v2_idiom_exercise_action_as_principal_v1",
      {
        p_user_id: "00000000-0000-4000-8000-000000000001",
        p_target_id: "00000000-0000-4000-8000-000000000010",
        p_state_revision: "untracked",
        p_review_result: "success",
        p_client_event_id: "00000000-0000-4000-8000-000000000002",
        p_direction: "direct",
        p_training_session_id: "00000000-0000-4000-8000-000000000012",
        p_source_context: null,
      },
    );
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        contractVersion: "platform-action-v2",
        actionId: "review-exercise",
        accepted: true,
        exercise: expect.objectContaining({
          targetId: "00000000-0000-4000-8000-000000000010",
          family: "idiom",
          direction: "direct",
        }),
      }),
    );
  });

  test.each(["accepted", "duplicate"])("returns a translation grade receipt for RPC status %s", async status => {
    process.env.PLATFORM_V2_TRANSLATION_EXERCISES_ENABLED = "1";
    rpc.mockResolvedValueOnce({
      data: {
        status,
        actionId: "review-exercise",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        family: "translation",
        targetId: "00000000-0000-4000-8000-000000000010",
        targetKey: "translation:entry-1:node-1:recall",
        direction: "recall",
        state: {
          stateRevision: "00000000-0000-4000-8000-000000000011",
          fsrsStability: 2,
          fsrsDifficulty: 5,
          fsrsReps: 1,
          fsrsLapses: 0,
          fsrsLastGrade: 3,
          fsrsLastInterval: 1,
          fsrsTargetRetention: 0.9,
          fsrsParamsVersion: "fsrs-v1",
          fsrsEnabled: true,
          nextReviewAt: "2026-09-14T08:00:00.000Z",
          lastSeenAt: "2026-09-13T08:00:00.000Z",
          lastReviewedAt: "2026-09-13T08:00:00.000Z",
          seenCount: 1,
          successCount: 1,
          lastResult: "success",
          hidden: false,
          frozenUntil: null,
          inLearning: false,
          learningDueAt: null,
        },
      },
      error: null,
    });
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request({
        actionId: "review-exercise",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        trainingSessionId: "00000000-0000-4000-8000-000000000012",
        target: {
          kind: "training-exercise",
          targetId: "00000000-0000-4000-8000-000000000010",
          family: "translation",
          direction: "recall",
          stateRevision: "untracked",
        },
        reviewResult: "success",
      }),
    );

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      "perform_platform_v2_translation_exercise_action_as_principal_v1",
      expect.objectContaining({
        p_target_id: "00000000-0000-4000-8000-000000000010",
        p_direction: "recall",
        p_training_session_id: "00000000-0000-4000-8000-000000000012",
      }),
    );
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        actionId: "review-exercise",
        accepted: true,
        exercise: expect.objectContaining({
          family: "translation",
          direction: "recall",
        }),
      }),
    );
  });

  test.each(["idiom", "translation"] as const)(
    "settles Known-first %s grades without treating infrastructure failures as conflicts",
    async family => {
      process.env.PLATFORM_V2_TRANSLATION_EXERCISES_ENABLED = "1";
      rpc.mockResolvedValueOnce({ data: null, error: { message: "exercise_is_known" } })
        .mockResolvedValueOnce({ data: null, error: { message: "database_unavailable" } });
      const { POST } = await import("@/app/api/platform/v2/actions/route");
      const body = {
        actionId: "review-exercise",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        trainingSessionId: "00000000-0000-4000-8000-000000000012",
        target: {
          kind: "training-exercise",
          family,
          direction: family === "idiom" ? "direct" : "recall",
          targetId: "00000000-0000-4000-8000-000000000010",
          stateRevision: "untracked",
        },
        reviewResult: "success",
      };
      const known = await POST(request(body));
      expect(known.status).toBe(409);
      await expect(known.json()).resolves.toEqual({ error: "training_exercise_not_available" });
      const infrastructureFailure = await POST(request(body));
      expect(infrastructureFailure.status).toBe(500);
      await expect(infrastructureFailure.json()).resolves.toEqual({ error: "platform_v2_exercise_action_failed" });
    },
  );

  test("keeps idiom exercise actions dark with their own rollout flag", async () => {
    delete process.env.PLATFORM_V2_IDIOM_EXERCISES_ENABLED;
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request({
        actionId: "review-exercise",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        trainingSessionId,
        target: {
          kind: "training-exercise",
          targetId: "00000000-0000-4000-8000-000000000010",
          family: "idiom",
          direction: "direct",
          stateRevision: "untracked",
        },
        reviewResult: "success",
      }),
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "platform_v2_idiom_exercises_not_enabled",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  test("rejects a stale Undo as a typed conflict", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "platform_known_mark_conflict" },
    });
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request({
        actionId: "undo-known",
        clientEventId: "00000000-0000-4000-8000-000000000007",
        trainingSessionId,
        target: {
          kind: "sense-card",
          entryId: "00000000-0000-4000-8000-000000000003",
          cardTypeId: "word-to-definition",
          stateRevision: "00000000-0000-4000-8000-000000000006",
          activeKnownMarkId: "00000000-0000-4000-8000-000000000004",
          knownMarkRevision: "00000000-0000-4000-8000-000000000005",
        },
      }),
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "known_mark_conflict",
    });
  });

  test("rejects a superseded training queue as a typed conflict", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "training_session_superseded" },
    });
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request({
        actionId: "review-card",
        clientEventId: "00000000-0000-4000-8000-000000000007",
        trainingSessionId: "00000000-0000-4000-8000-000000000009",
        target: {
          kind: "sense-card",
          entryId: "00000000-0000-4000-8000-000000000003",
          cardTypeId: "word-to-definition",
          stateRevision: "00000000-0000-4000-8000-000000000006",
        },
        reviewResult: "success",
      }),
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "training_session_superseded",
    });
  });

  test("returns a typed conflict when an action is not available in the current phase", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "platform_action_not_available" },
    });
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request({
        actionId: "start-learning",
        clientEventId: "00000000-0000-4000-8000-000000000008",
        trainingSessionId,
        target: {
          kind: "sense-card",
          entryId: "00000000-0000-4000-8000-000000000003",
          cardTypeId: "word-to-definition",
          stateRevision: "00000000-0000-4000-8000-000000000009",
        },
      }),
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "action_not_available",
    });
  });

  test("rejects malformed targets before invoking the database", async () => {
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request({
        actionId: "undo-known",
        clientEventId: "not-a-uuid",
        target: {
          kind: "sense-card",
          entryId: "not-a-uuid",
          cardTypeId: "word-to-definition",
          stateRevision: "",
        },
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "invalid_client_event_id",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  test("records a privacy-safe commit-then-disconnect outcome for a duplicate retry", async () => {
    const telemetry = vi.spyOn(console, "info").mockImplementation(() => undefined);
    rpc.mockResolvedValueOnce({
      data: {
        status: "duplicate",
        actionId: "review-card",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        card: {
          cardTypeId: "word-to-definition",
          scheduler: { phase: "reviewing", repeatCount: 4 },
          knownMark: null,
          stateRevision: "00000000-0000-4000-8000-000000000006",
        },
      },
      error: null,
    });
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request(
        {
          actionId: "review-card",
          clientEventId: "00000000-0000-4000-8000-000000000002",
          trainingSessionId,
          target: {
            kind: "sense-card",
            entryId: "00000000-0000-4000-8000-000000000003",
            cardTypeId: "word-to-definition",
            stateRevision: "00000000-0000-4000-8000-000000000005",
          },
          reviewResult: "success",
        },
        { "x-platform-action-attempt": "2" },
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("x-platform-review-outcome")).toBe(
      "commit_then_disconnect",
    );
    expect(telemetry).toHaveBeenCalledWith("[platform.training.review]", {
      actionId: "review-card",
      attempt: 2,
      cardTypeId: "word-to-definition",
      clientEventId: "00000000-0000-4000-8000-000000000002",
      outcome: "commit_then_disconnect",
      requestId: expect.any(String),
    });
    expect(JSON.stringify(telemetry.mock.calls)).not.toContain("success");
  });

  test("records a genuinely newer remote state after an ambiguous attempt", async () => {
    const telemetry = vi.spyOn(console, "info").mockImplementation(() => undefined);
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "platform_card_state_conflict" },
    });
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request(
        {
          actionId: "review-card",
          clientEventId: "00000000-0000-4000-8000-000000000002",
          trainingSessionId,
          target: {
            kind: "sense-card",
            entryId: "00000000-0000-4000-8000-000000000003",
            cardTypeId: "word-to-definition",
            stateRevision: "00000000-0000-4000-8000-000000000005",
          },
          reviewResult: "hard",
        },
        { "x-platform-action-attempt": "2" },
      ),
    );

    expect(response.status).toBe(409);
    expect(response.headers.get("x-platform-review-outcome")).toBe(
      "newer_remote_state",
    );
    expect(telemetry).toHaveBeenCalledWith(
      "[platform.training.review]",
      expect.objectContaining({
        attempt: 2,
        clientEventId: "00000000-0000-4000-8000-000000000002",
        outcome: "newer_remote_state",
      }),
    );
  });

  test.each([
    {
      name: "timeout before commit",
      receiptStatus: "accepted",
      attempt: "2",
      outcome: "timeout_before_commit",
    },
    {
      name: "duplicate retry",
      receiptStatus: "duplicate",
      attempt: "1",
      outcome: "duplicate_retry",
    },
  ])("records the correlated $name outcome", async ({ receiptStatus, attempt, outcome }) => {
    const telemetry = vi.spyOn(console, "info").mockImplementation(() => undefined);
    rpc.mockResolvedValueOnce({
      data: {
        status: receiptStatus,
        actionId: "review-card",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        card: {
          cardTypeId: "word-to-definition",
          scheduler: { phase: "reviewing", repeatCount: 4 },
          knownMark: null,
          stateRevision: "00000000-0000-4000-8000-000000000006",
        },
      },
      error: null,
    });
    const { POST } = await import("@/app/api/platform/v2/actions/route");

    const response = await POST(
      request(
        {
          actionId: "review-card",
          clientEventId: "00000000-0000-4000-8000-000000000002",
          trainingSessionId,
          target: {
            kind: "sense-card",
            entryId: "00000000-0000-4000-8000-000000000003",
            cardTypeId: "word-to-definition",
            stateRevision: "00000000-0000-4000-8000-000000000005",
          },
          reviewResult: "success",
        },
        { "x-platform-action-attempt": attempt },
      ),
    );

    expect(response.headers.get("x-platform-review-outcome")).toBe(outcome);
    expect(telemetry).toHaveBeenCalledWith(
      "[platform.training.review]",
      expect.objectContaining({
        clientEventId: "00000000-0000-4000-8000-000000000002",
        outcome,
      }),
    );
  });

  test("reads an authoritative review receipt after both mutation responses disconnect", async () => {
    const telemetry = vi.spyOn(console, "info").mockImplementation(() => undefined);
    rpc.mockResolvedValueOnce({
      data: {
        status: "accepted",
        actionId: "review-card",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        card: {
          cardTypeId: "word-to-definition",
          scheduler: { phase: "reviewing", repeatCount: 4 },
          knownMark: null,
          stateRevision: "00000000-0000-4000-8000-000000000006",
        },
      },
      error: null,
    });
    const { POST } = await import(
      "@/app/api/platform/v2/actions/reconcile/route"
    );

    const response = await POST(
      new NextRequest("http://localhost/api/platform/v2/actions/reconcile", {
        method: "POST",
        headers: {
          authorization: "Bearer user-token",
          "content-type": "application/json",
          origin: "chrome-extension://abc",
        },
        body: JSON.stringify({
          clientEventId: "00000000-0000-4000-8000-000000000002",
        }),
      }),
    );

    expect(rpc).toHaveBeenCalledWith(
      "reconcile_platform_v2_action_receipt_as_principal",
      {
        p_user_id: "00000000-0000-4000-8000-000000000001",
        p_client_event_id: "00000000-0000-4000-8000-000000000002",
      },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-platform-review-outcome")).toBe(
      "authoritative_receipt",
    );
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        contractVersion: "platform-action-v2",
        actionId: "review-card",
        clientEventId: "00000000-0000-4000-8000-000000000002",
        accepted: true,
      }),
    );
    expect(telemetry).toHaveBeenCalledWith(
      "[platform.training.review]",
      expect.objectContaining({
        clientEventId: "00000000-0000-4000-8000-000000000002",
        outcome: "authoritative_receipt",
      }),
    );
  });

  test("reads an authoritative Learn receipt after its mutation response disconnects", async () => {
    const telemetry = vi.spyOn(console, "info").mockImplementation(() => undefined);
    rpc.mockResolvedValueOnce({
      data: {
        status: "accepted",
        actionId: "start-learning",
        clientEventId: "00000000-0000-4000-8000-000000000012",
        card: {
          cardTypeId: "word-to-definition",
          scheduler: { phase: "learning", repeatCount: 1 },
          knownMark: null,
          stateRevision: "00000000-0000-4000-8000-000000000016",
        },
      },
      error: null,
    });
    const { POST } = await import(
      "@/app/api/platform/v2/actions/reconcile/route"
    );

    const response = await POST(
      new NextRequest("http://localhost/api/platform/v2/actions/reconcile", {
        method: "POST",
        headers: {
          authorization: "Bearer user-token",
          "content-type": "application/json",
          origin: "chrome-extension://abc",
        },
        body: JSON.stringify({
          clientEventId: "00000000-0000-4000-8000-000000000012",
        }),
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        contractVersion: "platform-action-v2",
        actionId: "start-learning",
        clientEventId: "00000000-0000-4000-8000-000000000012",
        accepted: true,
      }),
    );
    expect(telemetry).toHaveBeenCalledWith(
      "[platform.training.review]",
      expect.objectContaining({ actionId: "start-learning" }),
    );
  });

  test("reports that no authoritative receipt exists without exposing another user", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    rpc.mockResolvedValueOnce({ data: null, error: null });
    const { POST } = await import(
      "@/app/api/platform/v2/actions/reconcile/route"
    );

    const response = await POST(
      new NextRequest("http://localhost/api/platform/v2/actions/reconcile", {
        method: "POST",
        headers: {
          authorization: "Bearer user-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          clientEventId: "00000000-0000-4000-8000-000000000099",
        }),
      }),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: "action_receipt_not_found",
    });
    expect(rpc).toHaveBeenCalledWith(
      "reconcile_platform_v2_action_receipt_as_principal",
      {
        p_user_id: "00000000-0000-4000-8000-000000000001",
        p_client_event_id: "00000000-0000-4000-8000-000000000099",
      },
    );
  });
});
