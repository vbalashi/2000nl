import { beforeEach, describe, expect, test, vi } from "vitest";

const rpc = vi.fn();

vi.mock("@/lib/supabaseClient", () => ({
  supabase: {
    rpc,
    auth: {
      getUser: vi.fn(),
    },
    from: vi.fn(),
  },
}));

const importService = async () => {
  const service = await import("@/lib/trainingService");
  return {
    createTrainingScenarioCatalog: service.createTrainingScenarioCatalog,
    createTrainingSessionPlanKey: service.createTrainingSessionPlanKey,
    fetchNextTrainingWord: service.fetchNextTrainingWord,
    fetchNextTrainingWordByScenario: service.fetchNextTrainingWordByScenario,
    fetchTrainingSessionPlan: service.fetchTrainingSessionPlan,
    fetchTrainingSessionSnapshot: service.fetchTrainingSessionSnapshot,
    markTrainingSessionMemberUnavailable:
      service.markTrainingSessionMemberUnavailable,
    startTrainingSession: service.startTrainingSession,
    fetchScenarioStats: service.fetchScenarioStats,
    fetchTrainingScenarios: service.fetchTrainingScenarios,
  };
};

describe("trainingService next-word selection", () => {
  beforeEach(() => {
    vi.resetModules();
    rpc.mockReset();
  });

  const mockScenarioModes = (
    cardModes: string[] = ["word-to-definition", "definition-to-word"],
  ) => {
    rpc.mockResolvedValueOnce({
      data: [
        {
          id: "understanding",
          name_en: "Understanding",
          card_modes: cardModes,
        },
      ],
      error: null,
    });
  };

  test("fetchTrainingSessionPlan maps only a valid authoritative server snapshot", async () => {
    const { fetchTrainingSessionPlan } = await importService();
    rpc.mockResolvedValueOnce({
      data: {
        plannedNew: 3,
        plannedReview: 5,
        plannedPractice: 2,
        plannedTotal: 10,
        plannedAt: "2026-08-21T12:00:00.000Z",
      },
      error: null,
    });

    await expect(
      fetchTrainingSessionPlan("user-1", ["word-to-definition"], {
        listId: "list-1",
        listType: "user",
        cardFilter: "both",
      }),
    ).resolves.toEqual({
      plannedNew: 3,
      plannedReview: 5,
      plannedPractice: 2,
      plannedTotal: 10,
      plannedAt: "2026-08-21T12:00:00.000Z",
    });
    expect(rpc).toHaveBeenCalledWith("get_training_session_plan", {
      p_user_id: "user-1",
      p_card_type_ids: ["word-to-definition"],
      p_list_id: "list-1",
      p_list_type: "user",
      p_card_filter: "both",
      p_new_review_ratio: 2,
      p_session_size: 15,
      p_training_filter: {},
    });
  });

  test("preserves the requested action budget when fewer eligible cards are available", async () => {
    const { fetchTrainingSessionPlan } = await importService();
    rpc.mockResolvedValueOnce({
      data: {
        requestedTotal: 5,
        plannedNew: 0,
        plannedReview: 3,
        plannedPractice: 0,
        plannedTotal: 3,
        plannedAt: "2026-09-11T12:00:00.000Z",
      },
      error: null,
    });

    await expect(
      fetchTrainingSessionPlan("user-1", ["word-to-definition"], {
        cardFilter: "both",
        sessionSize: 5,
      }),
    ).resolves.toEqual({
      requestedTotal: 5,
      plannedNew: 0,
      plannedReview: 3,
      plannedPractice: 0,
      plannedTotal: 3,
      plannedAt: "2026-09-11T12:00:00.000Z",
    });
  });

  test("both noun articles and neither produce the same unrestricted training plan", async () => {
    const { createTrainingSessionPlanKey } = await importService();
    const { isTrainingFocusFilterActive } = await import("@/lib/training/selectionService");
    const empty = {dateWindow:"all" as const};
    const both = {...empty,nounArticles:["de","het"] as ("de"|"het")[]};
    expect(isTrainingFocusFilterActive(both)).toBe(false);
    expect(createTrainingSessionPlanKey("user-1",["word-to-definition"],{cardFilter:"both",trainingFilter:{...both,partOfSpeech:["zn"]}})).toBe(
      createTrainingSessionPlanKey("user-1",["word-to-definition"],{cardFilter:"both",trainingFilter:{...empty,partOfSpeech:["zn"]}}),
    );
    expect(createTrainingSessionPlanKey("user-1",["word-to-definition"],{cardFilter:"both",trainingFilter:both})).toBe(
      createTrainingSessionPlanKey("user-1",["word-to-definition"],{cardFilter:"both",trainingFilter:empty}),
    );
  });

  test("creates an exact stable plan key from user, modes, list, and filter", async () => {
    const { createTrainingSessionPlanKey } = await importService();
    const scope = {
      listId: "list-1",
      listType: "user" as const,
      cardFilter: "review" as const,
      trainingFilter: {
        dateWindow: "today" as const,
        timezone: "Europe/Amsterdam",
        sourceKind: "youtube",
        partOfSpeech: ["ww", "zn"] as ("ww" | "zn")[],
        nounArticles: ["de"] as ("de" | "het")[],
      },
    };

    const first = createTrainingSessionPlanKey(
      "user-1",
      ["word-to-definition", "word-to-definition"],
      scope,
    );
    const same = createTrainingSessionPlanKey(
      "user-1",
      ["word-to-definition"],
      { ...scope, trainingFilter: { ...scope.trainingFilter, partOfSpeech: ["zn", "ww"] as ("ww" | "zn")[] } },
    );
    const changed = createTrainingSessionPlanKey(
      "user-1",
      ["definition-to-word"],
      scope,
    );

    expect(first).toBe(same);
    expect(changed).not.toBe(first);
    expect(createTrainingSessionPlanKey("user-1", ["word-to-definition"], {
      ...scope,
      trainingFilter: { ...scope.trainingFilter, nounArticles: ["het"] },
    })).not.toBe(first);
    expect(createTrainingSessionPlanKey("user-1", ["word-to-definition"], {
      ...scope,
      newReviewRatio: 5,
    })).not.toBe(first);
    const selectedDictionaries = {
      cardFilter: "new" as const,
      trainingFilter: {
        dateWindow: "all" as const,
        dictionaryScope: { mode: "selected" as const, languageCode: "nl", dictionaryIds: ["dict-b", "dict-a"] },
      },
    };
    expect(createTrainingSessionPlanKey("user-1", ["word-to-definition"], selectedDictionaries))
      .toBe(createTrainingSessionPlanKey("user-1", ["word-to-definition"], {
        ...selectedDictionaries,
        trainingFilter: {
          ...selectedDictionaries.trainingFilter,
          dictionaryScope: { ...selectedDictionaries.trainingFilter.dictionaryScope, dictionaryIds: ["dict-a", "dict-b"] },
        },
      }));
  });

  test("dictionary material reaches the authenticated session-start RPC without a list", async () => {
    const { startTrainingSession } = await importService();
    rpc.mockResolvedValueOnce({
      data: {
        sessionId: "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed88d",
        plannedNew: 1,
        plannedReview: 0,
        plannedPractice: 0,
        plannedTotal: 1,
        plannedAt: "2026-09-10T12:00:00.000Z",
      },
      error: null,
    });
    await startTrainingSession("user-1", ["word-to-definition"], {
      listId: null,
      cardFilter: "new",
      trainingFilter: {
        dateWindow: "all",
        dictionaryScope: { mode: "selected", languageCode: "nl", dictionaryIds: ["dict-b", "dict-a"] },
      },
    }, "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed001", 6);
    expect(rpc).toHaveBeenCalledWith("start_training_session", expect.objectContaining({
      p_list_id: null,
      p_training_filter: expect.objectContaining({
        dictionaryScope: { mode: "selected", languageCode: "nl", dictionaryIds: ["dict-a", "dict-b"] },
      }),
    }));
  });

  test("session-start material denial remains distinguishable from an empty candidate pool", async () => {
    const { startTrainingSession } = await importService();
    rpc.mockResolvedValueOnce({ data: null, error: { message: "training_material_unavailable" } });
    await expect(startTrainingSession("user-1", ["word-to-definition"], {
      listId: null,
      cardFilter: "new",
      trainingFilter: { dateWindow: "all", dictionaryScope: { mode: "all", languageCode: "nl" } },
    }, "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed001", 6))
      .rejects.toThrow("training_material_unavailable");
  });

  test("session-start timeout is surfaced as a safe retryable error class", async () => {
    const { startTrainingSession } = await importService();
    rpc.mockResolvedValueOnce({ data: null, error: {
      code: "57014",
      message: "statement timeout; sensitive details omitted",
      details: "private query details",
      hint: "private hint",
    } });
    await expect(startTrainingSession("user-1", ["word-to-definition"], {
      listId: null,
      cardFilter: "new",
      trainingFilter: { dateWindow: "all" },
    }, "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed001", 6))
      .rejects.toThrow("training_session_start_timeout");
  });

  test("non-timeout SQLSTATE 57014 remains a generic start failure", async () => {
    const { startTrainingSession } = await importService();
    rpc.mockResolvedValueOnce({ data: null, error: {
      code: "57014",
      message: "canceling statement due to administrator command",
    } });
    await expect(startTrainingSession("user-1", ["word-to-definition"], {
      listId: null,
      cardFilter: "new",
      trainingFilter: { dateWindow: "all" },
    }, "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed001", 6))
      .rejects.toThrow("training_session_start_failed");
  });

  test("starts a server-latched session and returns its opaque id", async () => {
    const { startTrainingSession } = await importService();
    rpc.mockResolvedValueOnce({
      data: {
        sessionId: "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed88d",
        runStatus: "active",
        runGeneration: 7,
        sessionSize: "5",
        plannedNew: 3,
        plannedReview: 2,
        plannedPractice: 0,
        plannedTotal: 5,
        plannedAt: "2026-09-10T12:00:00.000Z",
      },
      error: null,
    });

    await expect(
      startTrainingSession("user-1", ["word-to-definition"], {
        listId: "list-1",
        listType: "user",
        cardFilter: "both",
        sessionSize: 5,
        trainingFilter: {
          dateWindow: "all",
          partOfSpeech: ["ww"],
          nounArticles: ["de"],
        },
      }, "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed001", 6),
    ).resolves.toEqual({
      sessionId: "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed88d",
      runStatus: "active",
      runGeneration: 7,
      plannedNew: 3,
      plannedReview: 2,
      plannedPractice: 0,
      plannedTotal: 5,
      plannedAt: "2026-09-10T12:00:00.000Z",
    });
    expect(rpc).toHaveBeenCalledWith("start_training_session", {
      p_user_id: "user-1",
      p_card_type_ids: ["word-to-definition"],
      p_list_id: "list-1",
      p_list_type: "user",
      p_card_filter: "both",
      p_new_review_ratio: 2,
      p_training_filter: {
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        dateWindow: "all",
        partOfSpeech: ["ww"],
        nounArticles: ["de"],
      },
      p_session_size: "5",
      p_request_id: "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed001",
      p_expected_run_generation: 6,
    });
  });

  test("fetchTrainingSessionPlan rejects inconsistent or failed snapshots", async () => {
    const { fetchTrainingSessionPlan } = await importService();
    rpc.mockResolvedValueOnce({
      data: {
        plannedNew: 3,
        plannedReview: 5,
        plannedPractice: 0,
        plannedTotal: 99,
        plannedAt: "2026-08-21T12:00:00.000Z",
      },
      error: null,
    });
    await expect(
      fetchTrainingSessionPlan("user-1", ["word-to-definition"], {
        cardFilter: "both",
      }),
    ).resolves.toBeNull();

    rpc.mockResolvedValueOnce({ data: null, error: { message: "offline" } });
    await expect(
      fetchTrainingSessionPlan("user-1", ["word-to-definition"], {
        cardFilter: "both",
      }),
    ).resolves.toBeNull();
  });

  test("fetchTrainingSessionSnapshot maps the latched members and normalizes enum size", async () => {
    const { fetchTrainingSessionSnapshot } = await importService();
    rpc.mockResolvedValueOnce({
      data: {
        sessionId: "session-1",
        runStatus: "superseded",
        runGeneration: null,
        sessionSize: "5",
        plannedNew: 2,
        plannedReview: 3,
        plannedPractice: 0,
        plannedTotal: 5,
        completedActions: 1,
      planRevision: 2,
        completionReason: null,
        plannedAt: "2026-09-10T12:00:00.000Z",
        members: [
          {
            ordinal: 1,
            entryId: "entry-1",
            cardTypeId: "word-to-definition",
            queueSource: "new",
            consumedAt: null,
            unavailableAt: "2026-09-10T12:01:00.000Z",
            unavailableReason: "known",
          },
          {
            ordinal: 2,
            entryId: "entry-2",
            cardTypeId: "word-to-definition",
            queueSource: "review",
            consumedAt: "2026-09-10T12:01:00.000Z",
            unavailableAt: null,
          },
        ],
      },
      error: null,
    });

    await expect(fetchTrainingSessionSnapshot("user-1", "session-1")).resolves.toEqual({
      sessionId: "session-1",
      runStatus: "superseded",
      runGeneration: null,
      sessionSize: 5,
      plannedNew: 2,
      plannedReview: 3,
      plannedPractice: 0,
      plannedTotal: 5,
      completedActions: 1,
      planRevision: 2,
      completionReason: null,
      plannedAt: "2026-09-10T12:00:00.000Z",
      members: [
        {
          ordinal: 1,
          entryId: "entry-1",
          cardTypeId: "word-to-definition",
          queueSource: "new",
          consumedAt: null,
          unavailableAt: "2026-09-10T12:01:00.000Z",
          unavailableReason: "known",
        },
        {
          ordinal: 2,
          entryId: "entry-2",
          cardTypeId: "word-to-definition",
          queueSource: "review",
          consumedAt: "2026-09-10T12:01:00.000Z",
          unavailableAt: null,
        },
      ],
    });
    expect(rpc).toHaveBeenCalledWith("get_training_session_snapshot", {
      p_user_id: "user-1",
      p_session_id: "session-1",
    });
  });

  test("fetchTrainingSessionSnapshot preserves transport errors for retryable resume", async () => {
    const { fetchTrainingSessionSnapshot } = await importService();
    const error = { message: "offline" };
    rpc.mockResolvedValueOnce({ data: null, error });

    await expect(
      fetchTrainingSessionSnapshot("user-1", "session-1"),
    ).rejects.toEqual(error);
  });

  test("marks a session member unavailable with an explicit reason", async () => {
    const { markTrainingSessionMemberUnavailable } = await importService();
    rpc.mockResolvedValueOnce({
      data: {
        status: "unavailable",
        ordinal: 2,
        reason: "reverse-definition-missing",
        remaining: 3,
      },
      error: null,
    });

    await expect(
      markTrainingSessionMemberUnavailable(
        "user-1",
        "session-1",
        "entry-2",
        "definition-to-word",
        "reverse-definition-missing",
      ),
    ).resolves.toEqual({
      status: "unavailable",
      ordinal: 2,
      reason: "reverse-definition-missing",
      remaining: 3,
    });
    expect(rpc).toHaveBeenCalledWith("mark_training_session_member_unavailable", {
      p_user_id: "user-1",
      p_session_id: "session-1",
      p_entry_id: "entry-2",
      p_card_type_id: "definition-to-word",
      p_reason: "reverse-definition-missing",
    });
  });

  test("fetchNextTrainingWord forwards modes, list scope, card filter, queue turn, and excludes", async () => {
    const { fetchNextTrainingWord } = await importService();

    rpc.mockResolvedValueOnce({
      data: [
        {
          id: "word-1",
          headword: "huis",
          part_of_speech: "zn",
          gender: "het",
          raw: { meanings: [{ definition: "Een gebouw" }] },
          is_nt2_2000: true,
          meanings_count: 1,
          mode: "definition-to-word",
          stats: {
            source: "review",
            mode: "definition-to-word",
            stability: 4.25,
            new_today: 2,
            daily_new_limit: 10,
            new_pool_size: 7,
            learning_due_count: 3,
            review_pool_size: 5,
          },
        },
      ],
      error: null,
    });

    const word = await fetchNextTrainingWord(
      "user-1",
      ["word-to-definition", "definition-to-word"],
      ["skip-1"],
      { listId: "list-1", listType: "user" },
      "review",
      "review",
      ["word-2:definition-to-word"],
    );

    expect(rpc).toHaveBeenCalledWith("get_next_card", {
      p_user_id: "user-1",
      p_card_type_ids: ["word-to-definition", "definition-to-word"],
      p_exclude_entry_ids: ["skip-1"],
      p_exclude_card_keys: ["word-2:definition-to-word"],
      p_card_filter: "review",
      p_queue_turn: "review",
      p_allow_practice: false,
      p_list_id: "list-1",
      p_list_type: "user",
    });
    expect(word).toEqual(
      expect.objectContaining({
        id: "word-1",
        headword: "huis",
        part_of_speech: "zn",
        gender: "het",
        is_nt2_2000: true,
        meanings_count: 1,
        isFirstEncounter: false,
        mode: "definition-to-word",
        debugStats: expect.objectContaining({
          source: "review",
          mode: "definition-to-word",
          stability: 4.25,
          ef: 4.25,
          new_today: 2,
          daily_new_limit: 10,
          new_pool_size: 7,
          learning_due_count: 3,
          review_pool_size: 5,
        }),
      }),
    );
  });

  test("uses the session selector when an opaque session id is supplied", async () => {
    const { fetchNextTrainingWord } = await importService();
    rpc.mockResolvedValueOnce({
      data: [
        {
          id: "word-session-1",
          headword: "sessie",
          raw: { meanings: [{ definition: "vaste reeks" }] },
          mode: "word-to-definition",
          stats: { source: "new", mode: "word-to-definition" },
          trainingSessionId: "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed88d",
          trainingSessionOrdinal: 1,
        },
      ],
      error: null,
    });

    await expect(
      fetchNextTrainingWord(
        "user-1",
        ["word-to-definition"],
        [],
        undefined,
        "both",
        "new",
        [],
        null,
        false,
        "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed88d",
      ),
    ).resolves.toEqual(
      expect.objectContaining({ id: "word-session-1", isFirstEncounter: true }),
    );
    expect(rpc).toHaveBeenCalledWith("get_next_training_session_card", {
      p_user_id: "user-1",
      p_session_id: "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed88d",
      p_exclude_card_keys: [],
    });
    expect(rpc).not.toHaveBeenCalledWith("get_next_card", expect.anything());
  });

  test("passes the current card exclusion to the session selector", async () => {
    const { fetchNextTrainingWord } = await importService();
    rpc.mockResolvedValueOnce({
      data: [
        {
          id: "word-session-2",
          headword: "volgende",
          raw: { meanings: [{ definition: "next" }] },
          mode: "word-to-definition",
          stats: { source: "new", mode: "word-to-definition" },
          trainingSessionId: "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed88d",
          trainingSessionOrdinal: 2,
        },
      ],
      error: null,
    });

    await expect(
      fetchNextTrainingWord(
        "user-1",
        ["word-to-definition"],
        [],
        undefined,
        "both",
        "new",
        ["word-session-1:word-to-definition"],
        null,
        false,
        "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed88d",
      ),
    ).resolves.toEqual(expect.objectContaining({ id: "word-session-2" }));

    expect(rpc).toHaveBeenCalledWith("get_next_training_session_card", {
      p_user_id: "user-1",
      p_session_id: "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed88d",
      p_exclude_card_keys: ["word-session-1:word-to-definition"],
    });
  });

  test("surfaces a permanent unavailable-member diagnostic without mutating selection", async () => {
    const { fetchNextTrainingWord } = await importService();
    rpc.mockResolvedValueOnce({
      data: [
        {
          trainingSessionUnavailable: true,
          trainingSessionId: "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed88d",
          trainingSessionOrdinal: 1,
          entryId: "entry-1",
          cardTypeId: "word-to-definition",
          reason: "dictionary-access-revoked",
        },
      ],
      error: null,
    });

    await expect(
      fetchNextTrainingWord(
        "user-1",
        ["word-to-definition"],
        [],
        undefined,
        "both",
        "new",
        [],
        null,
        false,
        "b7b1a7b8-4a5e-4b9f-88a3-8b5a8c7ed88d",
      ),
    ).rejects.toMatchObject({
      name: "TrainingSessionMemberUnavailableError",
      diagnostic: expect.objectContaining({
        entryId: "entry-1",
        reason: "dictionary-access-revoked",
      }),
    });
  });

  test("fetchNextTrainingWordByScenario resolves scenario modes and preserves RPC mode for first encounters", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();

    mockScenarioModes();
    rpc.mockResolvedValueOnce({
      data: {
        id: "word-new",
        headword: "nieuw",
        raw: JSON.stringify({ meanings: [{ definition: "pas gemaakt" }] }),
        mode: "definition-to-word",
        stats: {
          source: "new",
          mode: "definition-to-word",
          stability: 0.1,
        },
      },
      error: null,
    });

    const word = await fetchNextTrainingWordByScenario(
      "user-1",
      "understanding",
      ["already-seen"],
      { listId: "list-1", listType: "curated" },
      "both",
      "new",
      ["already-seen:word-to-definition"],
    );

    expect(rpc).toHaveBeenNthCalledWith(1, "get_training_scenarios");
    expect(rpc).toHaveBeenNthCalledWith(2, "get_next_card", {
      p_user_id: "user-1",
      p_card_type_ids: ["word-to-definition", "definition-to-word"],
      p_exclude_entry_ids: ["already-seen"],
      p_exclude_card_keys: ["already-seen:word-to-definition"],
      p_card_filter: "both",
      p_queue_turn: "new",
      p_list_id: "list-1",
      p_list_type: "curated",
      p_allow_practice: false,
    });
    expect(word).toEqual(
      expect.objectContaining({
        id: "word-new",
        headword: "nieuw",
        raw: { meanings: [{ definition: "pas gemaakt" }] },
        isFirstEncounter: true,
        mode: "definition-to-word",
        debugStats: expect.objectContaining({
          source: "new",
          stability: 0.1,
          ef: 0.1,
        }),
      }),
    );
  });

  test("scenario selection does not classify a statement timeout as an empty result", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();
    rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: "57014",
        message: "canceling statement due to statement timeout",
      },
    });

    await expect(
      fetchNextTrainingWordByScenario(
        "user-1",
        "understanding",
        [],
        undefined,
        "both",
        "auto",
        [],
        ["word-to-definition"],
      ),
    ).rejects.toMatchObject({
      code: "57014",
      kind: "statement-timeout",
      message: "canceling statement due to statement timeout",
    });
  });

  test("scenario selection preserves a network rejection as a failure", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();
    rpc.mockRejectedValueOnce(new TypeError("fetch failed"));

    await expect(
      fetchNextTrainingWordByScenario(
        "user-1",
        "understanding",
        [],
        undefined,
        "both",
        "auto",
        [],
        ["word-to-definition"],
      ),
    ).rejects.toMatchObject({
      kind: "network",
      message: "fetch failed",
    });
  });

  test("SQLSTATE 57014 without timeout evidence remains a generic database cancellation", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();
    rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: "57014",
        message: "canceling statement due to administrator command",
      },
    });

    await expect(
      fetchNextTrainingWordByScenario(
        "user-1",
        "understanding",
        [],
        undefined,
        "both",
        "auto",
        [],
        ["word-to-definition"],
      ),
    ).rejects.toMatchObject({ kind: "database", code: "57014" });
  });

  test("structured statement-timeout evidence classifies SQLSTATE 57014 precisely", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();
    rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: "57014",
        message: "query canceled",
        hint: "statement timeout exceeded",
      },
    });

    await expect(
      fetchNextTrainingWordByScenario(
        "user-1",
        "understanding",
        [],
        undefined,
        "both",
        "auto",
        [],
        ["word-to-definition"],
      ),
    ).rejects.toMatchObject({ kind: "statement-timeout", code: "57014" });
  });

  test("SQLSTATE 57014 caused by a user request is a request cancellation", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();
    rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: "57014",
        message: "canceling statement due to user request",
      },
    });

    await expect(
      fetchNextTrainingWordByScenario(
        "user-1",
        "understanding",
        [],
        undefined,
        "both",
        "auto",
        [],
        ["word-to-definition"],
      ),
    ).rejects.toMatchObject({ kind: "request-cancelled", code: "57014" });
  });

  test("an aborted selection is classified as a request cancellation", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();
    rpc.mockRejectedValueOnce(
      new DOMException("The operation was aborted", "AbortError"),
    );

    await expect(
      fetchNextTrainingWordByScenario(
        "user-1",
        "understanding",
        [],
        undefined,
        "both",
        "auto",
        [],
        ["word-to-definition"],
      ),
    ).rejects.toMatchObject({ kind: "request-cancelled" });
  });

  test("scenario selection filters to supported audio card modes", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();

    mockScenarioModes(["listen-recognize", "listen-type"]);
    rpc.mockResolvedValueOnce({
      data: {
        id: "word-audio",
        headword: "huis",
        raw: JSON.stringify({
          audio_links: { nl: "/huis.mp3" },
          meanings: [{ definition: "woning" }],
        }),
        mode: "listen-recognize",
        stats: { source: "new", mode: "listen-recognize" },
      },
      error: null,
    });

    const word = await fetchNextTrainingWordByScenario(
      "user-1",
      "understanding",
      [],
      { listId: "audio-list", listType: "user" },
    );

    expect(rpc).toHaveBeenNthCalledWith(
      2,
      "get_next_card",
      expect.objectContaining({
        p_card_type_ids: ["listen-recognize"],
        p_list_id: "audio-list",
        p_list_type: "user",
      }),
    );
    expect(word?.mode).toBe("listen-recognize");
  });

  test("scenario selection returns null when a scenario only has unsupported modes", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();

    mockScenarioModes(["listen-type"]);

    const word = await fetchNextTrainingWordByScenario(
      "user-1",
      "understanding",
      [],
      { listId: "audio-list", listType: "user" },
    );

    expect(word).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("get_training_scenarios");
  });

  test("selection skips cross-reference-only rows and retries with the skipped id excluded", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();
    const payloads: any[] = [];

    mockScenarioModes();
    rpc
      .mockImplementationOnce(async (_fn, payload) => {
        payloads.push(structuredClone(payload));
        return {
          data: [
            {
              id: "cross-ref",
              headword: "zie",
              raw: { cross_reference: "huis", meanings: [] },
              stats: { source: "review" },
            },
          ],
          error: null,
        };
      })
      .mockImplementationOnce(async (_fn, payload) => {
        payloads.push(structuredClone(payload));
        return {
          data: [
            {
              id: "word-2",
              headword: "lopen",
              raw: { meanings: [{ definition: "gaan" }] },
              mode: "word-to-definition",
              stats: { source: "review", mode: "word-to-definition" },
            },
          ],
          error: null,
        };
      });

    const word = await fetchNextTrainingWordByScenario(
      "user-1",
      "understanding",
      ["initial-skip"],
    );

    expect(rpc.mock.calls.map((call) => call[0])).toEqual([
      "get_training_scenarios",
      "get_next_card",
      "get_next_card",
    ]);
    expect(payloads).toEqual([
      expect.objectContaining({
        p_exclude_entry_ids: ["initial-skip"],
        p_exclude_card_keys: [],
      }),
      expect.objectContaining({
        p_exclude_entry_ids: ["initial-skip", "cross-ref"],
        p_exclude_card_keys: [],
      }),
    ]);
    expect(word?.id).toBe("word-2");
  });

  test("selection returns null instead of using frontend list fallback when RPC returns no data", async () => {
    const { fetchNextTrainingWord } = await importService();

    rpc.mockResolvedValueOnce({ data: [], error: null });

    const word = await fetchNextTrainingWord(
      "user-1",
      ["definition-to-word"],
      ["already-used"],
      { listId: "list-1", listType: "curated" },
      "both",
      "auto",
    );

    expect(word).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(
      "get_next_card",
      expect.objectContaining({
        p_list_id: "list-1",
        p_list_type: "curated",
      }),
    );
  });

  test("scenario selection returns null instead of using list fallback when RPC returns no data", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();

    mockScenarioModes(["word-to-definition"]);
    rpc.mockResolvedValueOnce({ data: [], error: null });

    const word = await fetchNextTrainingWordByScenario(
      "user-1",
      "understanding",
      [],
      { listId: "list-1", listType: "curated" },
    );

    expect(word).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenNthCalledWith(2,
      "get_next_card",
      expect.objectContaining({
        p_card_type_ids: ["word-to-definition"],
        p_list_id: "list-1",
      }),
    );
  });

  test("scenario selection can restrict card modes with an explicit override", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();

    rpc.mockResolvedValueOnce({
      data: {
        id: "word-restricted",
        headword: "beperkt",
        raw: JSON.stringify({ meanings: [{ definition: "begrensd" }] }),
        mode: "definition-to-word",
        stats: { source: "review", mode: "definition-to-word" },
      },
      error: null,
    });

    await fetchNextTrainingWordByScenario(
      "user-1",
      "understanding",
      [],
      { listId: "list-1", listType: "user" },
      "both",
      "review",
      [],
      ["definition-to-word"],
    );

    expect(rpc).toHaveBeenNthCalledWith(
      1,
      "get_next_card",
      expect.objectContaining({
        p_card_type_ids: ["definition-to-word"],
        p_list_id: "list-1",
        p_list_type: "user",
      }),
    );
  });

  test("authoritative scenario modes supplied by bootstrap skip repeated scenario resolution", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();

    rpc.mockImplementation(async (rpcName: string) => {
      if (rpcName === "get_training_scenarios") {
        return {
          data: [
            {
              id: "understanding",
              name_en: "Understanding",
              card_modes: ["word-to-definition"],
            },
          ],
          error: null,
        };
      }
      return {
        data: {
          id: "word-ready",
          headword: "leren",
          raw: { meanings: [{ definition: "kennis opdoen" }] },
          mode: "word-to-definition",
          stats: { source: "review", mode: "word-to-definition" },
        },
        error: null,
      };
    });

    await fetchNextTrainingWordByScenario(
      "user-1",
      "understanding",
      [],
      { listId: "list-1", listType: "curated" },
      "both",
      "review",
      [],
      ["word-to-definition"],
    );

    expect(rpc.mock.calls.map(([rpcName]) => rpcName)).toEqual([
      "get_next_card",
    ]);
  });

  test("reuses one scenario catalog resolution across consecutive card selections", async () => {
    const {
      createTrainingScenarioCatalog,
      fetchNextTrainingWordByScenario,
    } = await importService();
    const catalog = createTrainingScenarioCatalog();
    let selectedIndex = 0;
    rpc.mockImplementation(async (rpcName: string) => {
      if (rpcName === "get_training_scenarios") {
        return {
          data: [
            {
              id: "understanding",
              name_en: "Understanding",
              card_modes: ["word-to-definition"],
            },
          ],
          error: null,
        };
      }
      selectedIndex += 1;
      return {
        data: {
          id: `word-${selectedIndex}`,
          headword: `woord${selectedIndex}`,
          raw: { meanings: [{ definition: `definitie ${selectedIndex}` }] },
          mode: "word-to-definition",
          stats: { source: "review", mode: "word-to-definition" },
        },
        error: null,
      };
    });

    await fetchNextTrainingWordByScenario(
      "user-1",
      "understanding",
      [],
      undefined,
      "both",
      "auto",
      [],
      undefined,
      undefined,
      catalog.resolveModes,
    );
    await fetchNextTrainingWordByScenario(
      "user-1",
      "understanding",
      [],
      undefined,
      "both",
      "auto",
      [],
      undefined,
      undefined,
      catalog.resolveModes,
    );

    expect(rpc.mock.calls.map(([rpcName]) => rpcName)).toEqual([
      "get_training_scenarios",
      "get_next_card",
      "get_next_card",
    ]);
  });

  test("a new Training bootstrap owns a fresh scenario catalog", async () => {
    const { createTrainingScenarioCatalog } = await importService();
    rpc.mockResolvedValue({
      data: [
        {
          id: "understanding",
          name_en: "Understanding",
          card_modes: ["word-to-definition"],
        },
      ],
      error: null,
    });

    const firstBootstrap = createTrainingScenarioCatalog();
    await firstBootstrap.fetch();
    await firstBootstrap.fetch();
    const nextBootstrap = createTrainingScenarioCatalog();
    await nextBootstrap.fetch();

    expect(rpc.mock.calls.map(([rpcName]) => rpcName)).toEqual([
      "get_training_scenarios",
      "get_training_scenarios",
    ]);
  });

  test("a Training scope revision invalidates its scenario catalog", async () => {
    const { createTrainingScenarioCatalog } = await importService();
    rpc.mockResolvedValue({
      data: [
        {
          id: "understanding",
          name_en: "Understanding",
          card_modes: ["word-to-definition"],
        },
      ],
      error: null,
    });
    const catalog = createTrainingScenarioCatalog();

    await catalog.fetch();
    await catalog.fetch();
    catalog.invalidate();
    await catalog.fetch();

    expect(rpc).toHaveBeenCalledTimes(2);
  });

  test("an explicit mode override bypasses scenario resolution safely", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();
    rpc.mockResolvedValueOnce({ data: [], error: null });
    const resolveModes = vi.fn().mockRejectedValue(new Error("must not run"));

    await fetchNextTrainingWordByScenario(
      "user-1",
      "understanding",
      [],
      undefined,
      "both",
      "auto",
      [],
      ["word-to-definition"],
      undefined,
      resolveModes,
    );

    expect(resolveModes).not.toHaveBeenCalled();
    expect(rpc.mock.calls.map(([rpcName]) => rpcName)).toEqual([
      "get_next_card",
    ]);
  });

  test("a rejected scenario request is not retained by the bootstrap catalog", async () => {
    const { createTrainingScenarioCatalog } = await importService();
    rpc
      .mockRejectedValueOnce(new Error("scenario network failed"))
      .mockResolvedValueOnce({
        data: [
          {
            id: "understanding",
            name_en: "Understanding",
            card_modes: ["word-to-definition"],
          },
        ],
        error: null,
      });
    const catalog = createTrainingScenarioCatalog();

    await expect(catalog.fetch()).rejects.toThrow("scenario network failed");
    await expect(catalog.fetch()).resolves.toEqual([
      expect.objectContaining({
        id: "understanding",
        cardModes: ["word-to-definition"],
      }),
    ]);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  test("a resolved Supabase scenario error is not retained by the bootstrap catalog", async () => {
    const { createTrainingScenarioCatalog } = await importService();
    rpc
      .mockResolvedValueOnce({
        data: null,
        error: { message: "scenario catalog unavailable" },
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: "understanding",
            name_en: "Understanding",
            card_modes: ["word-to-definition"],
          },
        ],
        error: null,
      });
    const catalog = createTrainingScenarioCatalog();

    await expect(Promise.all([catalog.fetch(), catalog.fetch()])).resolves.toEqual([
      [],
      [],
    ]);
    await expect(catalog.fetch()).resolves.toEqual([
      expect.objectContaining({ id: "understanding" }),
    ]);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  test("scenario selection returns null when an explicit mode override is empty", async () => {
    const { fetchNextTrainingWordByScenario } = await importService();

    mockScenarioModes(["word-to-definition", "definition-to-word"]);

    const word = await fetchNextTrainingWordByScenario(
      "user-1",
      "understanding",
      [],
      { listId: "list-1", listType: "user" },
      "both",
      "review",
      [],
      [],
    );

    expect(word).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  test("fetchTrainingScenarios maps RPC rows with defaults", async () => {
    const { fetchTrainingScenarios } = await importService();

    rpc.mockResolvedValueOnce({
      data: [
        {
        id: "understanding",
        name_en: "Understanding",
        description: "Read and understand",
        card_modes: ["word-to-definition"],
        graduation_threshold: 7,
      },
      {
        id: "speaking",
        name_en: "Speaking",
      },
      ],
      error: null,
    });

    await expect(fetchTrainingScenarios()).resolves.toEqual([
      {
        id: "understanding",
        nameEn: "Understanding",
        nameNl: undefined,
        description: "Read and understand",
        cardModes: ["word-to-definition"],
        graduationThreshold: 7,
        enabled: true,
        sortOrder: 0,
      },
      {
        id: "speaking",
        nameEn: "Speaking",
        nameNl: undefined,
        description: undefined,
        cardModes: [],
        graduationThreshold: 21,
        enabled: true,
        sortOrder: 0,
      },
    ]);
    expect(rpc).toHaveBeenCalledWith("get_training_scenarios");
  });

  test("fetchScenarioStats forwards list scope and applies conservative defaults", async () => {
    const { fetchScenarioStats } = await importService();

    rpc.mockResolvedValueOnce({
      data: {
        learned: 3,
        total: 10,
        scenario_id: "from-rpc",
        card_modes: ["definition-to-word"],
      },
      error: null,
    });

    await expect(
      fetchScenarioStats("user-1", "understanding", {
        listId: "list-1",
        listType: "user",
      }),
    ).resolves.toEqual({
      learned: 3,
      inProgress: 0,
      new: 0,
      total: 10,
      scenarioId: "from-rpc",
      cardModes: ["definition-to-word"],
      graduationThreshold: 21,
    });
    expect(rpc).toHaveBeenCalledWith("get_scenario_stats", {
      p_user_id: "user-1",
      p_scenario_id: "understanding",
      p_list_id: "list-1",
      p_list_type: "user",
    });
  });
});
