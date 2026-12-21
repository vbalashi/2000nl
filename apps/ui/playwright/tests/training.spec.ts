import { expect, test, type Page, type Route } from "@playwright/test";
import { installCurrentTrainingCardFixture } from "../support/trainingAttributionHarness";
import type { PlatformHeadwordGroupV2 } from "../../../../packages/shared/types/platformV2";
import {
  buildFakeSupabaseSession,
  installSupabaseSession,
} from "../utils/supabaseTestSession";

const entries = [
  {
    id: "word-1",
    headword: "huis",
    part_of_speech: "substantief",
    gender: "het",
    raw: {
      meanings: [
        {
          definition: "Een gebouw waar mensen wonen.",
          example: "Het huis aan de gracht is oud.",
          links: [{ label: "gracht", headword: "gracht" }],
        },
      ],
    },
  },
  {
    id: "word-2",
    headword: "gracht",
    part_of_speech: "substantief",
    gender: "de",
    raw: {
      meanings: [
        {
          definition: "Een waterloop in de stad.",
          example: "De gracht stroomt langs het huis.",
          links: [],
        },
      ],
    },
  },
];

const wordListItems = entries.map((entry, index) => ({
  rank: index + 1,
  word_id: entry.id,
  word_entries: entry,
}));

let nextWordIndex = 0;

const userSession = {
  id: "user-1",
  email: "tester@example.com",
};

const restHandler = async (route: any) => {
  const request = route.request();
  const method = request.method().toUpperCase();

  if (method === "OPTIONS") {
    await route.fulfill({ status: 204, body: "" });
    return;
  }

  const url = new URL(request.url());
  const pathname = url.pathname;

  // ---------------------------------------------------------------------------
  // RPCs used by TrainingScreen
  // ---------------------------------------------------------------------------

  if (pathname.endsWith("/rpc/get_next_card") ||
      pathname.endsWith("/rpc/get_next_training_session_card")) {
    const body = request.postDataJSON?.() ?? {};
    const excludedIds = new Set<string>(
      Array.isArray(body.p_exclude_entry_ids) ? body.p_exclude_entry_ids : [],
    );
    const excludedCardKeys = new Set<string>(
      Array.isArray(body.p_exclude_card_keys) ? body.p_exclude_card_keys : [],
    );
    const orderedEntries = [
      ...entries.slice(nextWordIndex),
      ...entries.slice(0, nextWordIndex),
    ];
    const pick =
      orderedEntries.find(
        (entry) =>
          !excludedIds.has(entry.id) &&
          !excludedCardKeys.has(`${entry.id}:word-to-definition`),
      ) ??
      entries[Math.min(nextWordIndex, entries.length - 1)];
    const pickIndex = entries.findIndex((entry) => entry.id === pick.id);
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify([
        {
          ...pick,
          mode: "word-to-definition",
          is_nt2_2000: false,
          meanings_count: pick.raw?.meanings?.length ?? 1,
          stats: {
            source: pickIndex === 0 ? "new" : "review",
            mode: "word-to-definition",
            interval: null,
            stability: null,
            new_today: 0,
            daily_new_limit: 10,
            new_pool_size: 0,
            learning_due_count: 0,
            review_pool_size: 0,
            next_review: null,
          },
        },
      ]),
    });
    return;
  }

  if (pathname.endsWith("/rpc/read_training_start_generation")) {
    await route.fulfill({ json: 0 });
    return;
  }

  if (pathname.endsWith("/rpc/start_training_session")) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sessionId: "training-session-fixture",
        runStatus: "active",
        runGeneration: 1,
        plannedNew: 1,
        plannedReview: 0,
        plannedPractice: 0,
        plannedTotal: 1,
        plannedAt: new Date(0).toISOString(),
      }),
    });
    return;
  }

  if (pathname.endsWith("/rpc/update_active_training_scope")) {
    const body = request.postDataJSON?.() ?? {};
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        language_code: body.p_language_code ?? "nl",
        active_list_id: body.p_list_id ?? "list-1",
        active_list_type: body.p_list_type ?? "curated",
        active_scenario: body.p_active_scenario ?? "understanding",
        card_filter: body.p_card_filter ?? "both",
        modes_enabled: body.p_modes_enabled ?? ["word-to-definition"],
        new_review_ratio: body.p_new_review_ratio ?? 2,
        has_saved_scope: true,
        is_valid: true,
      }),
    });
    return;
  }

  if (pathname.endsWith("/rpc/get_learning_preferences")) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        training_mode: "word-to-definition",
        modes_enabled: ["word-to-definition"],
        card_filter: "both",
        language_code: "nl",
        new_review_ratio: 2,
        active_scenario: "understanding",
      }),
    });
    return;
  }

  if (pathname.endsWith("/rpc/get_available_learning_languages")) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify([
        {
          code: "nl",
          label: "Nederlands",
          dictionary_count: 1,
          curated_list_count: 1,
          user_list_count: 0,
          has_training_eligible_lists: true,
        },
      ]),
    });
    return;
  }

  if (pathname.endsWith("/rpc/training_source_keys_v1")) {
    await route.fulfill({ json: ["curated:list-1", "dictionary:dictionary-1"] });
    return;
  }

  if (pathname.endsWith("/rpc/get_enabled_curated_training_list_ids_v1")) {
    await route.fulfill({ json: [{ id: "list-1" }] });
    return;
  }

  if (pathname.endsWith("/rpc/get_available_dictionary_sources") ||
      pathname.endsWith("/rpc/get_training_dictionary_sources_v1")) {
    const body = request.postDataJSON?.() ?? {};
    const languageCode = body.p_language_code ?? "nl";
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify([
        {
          id: "dictionary-1",
          language_code: languageCode,
          slug: languageCode === "nl" ? "nl-example" : "en-core",
          name: languageCode === "nl" ? "ExampleDictionary Dutch" : "English dictionary",
          kind: "curated",
          visibility: "public",
          is_editable: false,
          entry_count: entries.length,
        },
      ]),
    });
    return;
  }

  if (pathname.endsWith("/rpc/get_training_scenarios")) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify([
        {
          id: "understanding",
          name_en: "Understanding",
          name_nl: "Begrip",
          card_modes: ["word-to-definition"],
          graduation_threshold: 21,
          enabled: true,
          sort_order: 1,
        },
      ]),
    });
    return;
  }

  if (pathname.endsWith("/rpc/get_scenario_stats")) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        learned: 0,
        in_progress: 0,
        new: entries.length,
        total: entries.length,
        scenario_id: "understanding",
        card_modes: ["word-to-definition"],
        graduation_threshold: 21,
      }),
    });
    return;
  }

  if (pathname.endsWith("/rpc/get_available_word_lists")) {
    const body = request.postDataJSON?.() ?? {};
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        body.p_list_type === "user"
          ? []
          : [
              {
                id: "list-1",
                slug: "nt2-2000",
                name: "ExampleDictionary 2k",
                language_code: "nl",
                primary_language_code: "nl",
                is_primary: true,
                word_list_items: [{ count: entries.length }],
              },
            ],
      ),
    });
    return;
  }

  if (pathname.endsWith("/rpc/get_active_word_list")) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        active_list_id: "list-1",
        active_list_type: "curated",
      }),
    });
    return;
  }

  if (pathname.endsWith("/rpc/get_word_list_summary")) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "list-1",
        slug: "nt2-2000",
        name: "ExampleDictionary 2k",
        language_code: "nl",
        primary_language_code: "nl",
        is_primary: true,
        word_list_items: [{ count: entries.length }],
      }),
    });
    return;
  }

  if (pathname.endsWith("/rpc/get_detailed_training_stats")) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        newWordsToday: 0,
        newCardsToday: 0,
        dailyNewLimit: 10,
        reviewWordsDone: 0,
        reviewCardsDone: 0,
        reviewWordsDue: 0,
        reviewCardsDue: 0,
        totalWordsLearned: 0,
        totalWordsInList: 2000,
      }),
    });
    return;
  }

  if (pathname.endsWith("/rpc/handle_card_review")) {
    // Advance to the next word after a "review".
    nextWordIndex = Math.min(nextWordIndex + 1, entries.length - 1);
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ok: true }),
    });
    return;
  }

  if (pathname.endsWith("/rpc/get_user_card_state")) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        click_count: 0,
        last_seen_at: null,
        last_reviewed_at: new Date().toISOString(),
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
      }),
    });
    return;
  }

  if (pathname.endsWith("/rpc/record_card_view")) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ok: true }),
    });
    return;
  }

  if (pathname.endsWith("/rpc/fetch_dictionary_entry_gated")) {
    const body = request.postDataJSON?.() ?? {};
    const entry = entries.find((item) => item.headword === body.p_headword);
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(entry ? [{ ...entry, meanings_count: 1 }] : []),
    });
    return;
  }

  if (pathname.endsWith("/rpc/get_last_review_debug")) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(null),
    });
    return;
  }

  if (
    pathname.endsWith("/rpc/search_word_entries_gated") ||
    pathname.endsWith("/rpc/fetch_words_for_list_gated")
  ) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: entries.map((entry) => ({
          ...entry,
          is_nt2_2000: entry.id === "word-1",
          meanings_count: entry.raw?.meanings?.length ?? 1,
        })),
        total: entries.length,
        is_locked: false,
        max_allowed: null,
      }),
    });
    return;
  }

  // ---------------------------------------------------------------------------
  // Tables used by TrainingScreen + dictionary lookup
  // ---------------------------------------------------------------------------

  if (pathname.endsWith("/user_settings")) {
    if (method === "GET" || method === "HEAD") {
      await route.fulfill({
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          theme_preference: "system",
          modes_enabled: ["word-to-definition"],
          card_filter: "both",
          language_code: "nl",
          new_review_ratio: 2,
          active_scenario: "understanding",
          translation_lang: "off",
          preferences: { onboardingCompleted: true },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 201,
      headers: { "content-type": "application/json" },
      body: JSON.stringify([]),
    });
    return;
  }

  if (pathname.endsWith("/word_lists")) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify([{ id: "list-1", slug: "nt2-2000", name: "ExampleDictionary 2k", language_code: "nl" }]),
    });
    return;
  }

  if (pathname.endsWith("/word_list_items")) {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(wordListItems),
    });
    return;
  }

  if (pathname.endsWith("/user_word_status")) {
    if (request.method().toUpperCase() === "GET") {
      await route.fulfill({
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify([]),
      });
      return;
    }

    await route.fulfill({
      status: 201,
      headers: { "content-type": "application/json" },
      body: JSON.stringify([]),
    });
    return;
  }

  if (pathname.endsWith("/user_events")) {
    if (request.method().toUpperCase() === "GET") {
      await route.fulfill({
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify([]),
      });
      return;
    }

    await route.fulfill({
      status: 201,
      headers: { "content-type": "application/json" },
      body: JSON.stringify([]),
    });
    return;
  }

  if (pathname.endsWith("/word_entries")) {
    const headwordParam = url.searchParams.get("headword");
    const target = headwordParam?.startsWith("eq.")
      ? headwordParam.replace("eq.", "")
      : headwordParam;
    const entry = entries.find((item) => item.headword === target);

    if (method === "HEAD") {
      await route.fulfill({
        status: 200,
        headers: {
          // Supabase uses Prefer: count=exact and returns `content-range` for HEAD.
          "content-range": `0-${entry ? 0 : -1}/${entry ? 1 : 0}`,
        },
        body: "",
      });
      return;
    }

    await route.fulfill({
      status: entry ? 200 : 404,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(entry ? [entry] : []),
    });
    return;
  }

  await route.fulfill({
    status: 404,
    body: JSON.stringify({ error: "Not mocked" }),
  });
};

function buildLookupGroup(entry: typeof entries[number]): PlatformHeadwordGroupV2 {
  return {
      headwordGroupId: `group-${entry.id}`,
      dictionary: {
        dictionaryId: "dictionary-1",
        sourceLanguageCode: "nl",
        displayName: "ExampleDictionary Dutch",
        messageKey: "dictionary.source",
      },
      header: {
        text: entry.headword,
        partOfSpeech: {
          termId: `part-of-speech:${entry.part_of_speech}`,
          messageKey: "partOfSpeech.source",
          sourceValue: entry.part_of_speech,
        },
      },
      senseCount: entry.raw.meanings.length,
      entryCount: 1,
      indicators: [],
      entries: [
        {
          kind: "sense-card",
          sourceVersion: 1,
          entryId: entry.id,
          meaningOrdinal: 1,
          partOfSpeech: {
            termId: `part-of-speech:${entry.part_of_speech}`,
            messageKey: "partOfSpeech.source",
            sourceValue: entry.part_of_speech,
          },
          card: null,
          contentRevision: `revision-${entry.id}`,
          reportContentRevision: `revision-${entry.id}`,
          summaryContentNodeId: `definition-${entry.id}`,
          contentNodes: [
            {
              contentNodeId: `definition-${entry.id}`,
              parentContentNodeId: null,
              kind: "definition",
              order: 0,
              text: entry.raw.meanings[0]?.definition ?? "",
              sourceTextFingerprint: `fingerprint-${entry.id}`,
              translations: [],
            },
          ],
          translation: null,
          capabilities: [],
        },
      ],
    };
}

async function setupAuthenticatedTrainingPage(page: Page) {
  // Product admission is independent of the synthetic Auth session below.
  await page.route("**/api/admission", async route => {
    const authorized = route.request().method() === "POST" &&
      /^Bearer \S+$/.test(route.request().headers().authorization ?? "");
    await route.fulfill({ status: authorized ? 200 : 401, json: authorized
      ? { enabled: true, status: "approved", mode: "approval-required" }
      : { error: "unauthorized" } });
  });
  nextWordIndex = 0;

  let trainingSetups = {
    revision: 0,
    document: { schemaVersion: 1, trainings: [], mainTrainingId: null },
  };
  let materialPreferences = {
    revision: 0,
    document: {
      schemaVersion: 1,
      learningLanguages: [],
      disabledDictionaryIds: [],
    },
  };

  await page.route("**/api/training/setups", async (route: Route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON?.() ?? {};
      trainingSetups = {
        revision: trainingSetups.revision + 1,
        document: body.document,
      };
    }
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(trainingSetups),
    });
  });

  await page.route("**/api/settings/material", async (route: Route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON?.() ?? {};
      materialPreferences = {
        revision: materialPreferences.revision + 1,
        document: body.document,
      };
    }
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(materialPreferences),
    });
  });

  await page.route("**/auth/v1/user**", async (route: Route) => {
    const method = route.request().method().toUpperCase();
    if (method === "OPTIONS") {
      await route.fulfill({ status: 204, body: "" });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: userSession.id, email: userSession.email }),
    });
  });

  await page.route("**/api/library/category-search", async route => {
    const body = route.request().postDataJSON();
    const query = String(body.query).toLowerCase();
    const items = entries.filter(entry=>entry.headword.toLowerCase().includes(query)).map(entry=>({headwordGroupId:buildLookupGroup(entry).headwordGroupId,entry:{id:entry.id,headword:entry.headword},dictionary:{id:"dictionary-example",name:"ExampleDictionary Dutch"}}));
    await route.fulfill({json:{groups:[{id:body.group,items,total:items.length,...(["headwords","alphabetical"].includes(body.group)?{wordGroupCount:items.length}:{}),page:{hasMore:false,nextCursor:null}}]}});
  });

  await page.route(
    /\/api\/(?:platform\/v2\/lookup|library\/(?:search|articles))$/,
    async (route: Route) => {
    const body = route.request().postDataJSON?.() ?? {};
    const isLibrarySearch = new URL(route.request().url()).pathname === "/api/library/search";
    const query = typeof body.query === "string" ? body.query : "";
    const matchingEntries = entries.filter((entry) =>
      Array.isArray(body.entryIds) ? body.entryIds.includes(entry.id) : body.entryId ? body.entryId === entry.id :
      entry.headword.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
    );

    const groups = matchingEntries.map(buildLookupGroup);

    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contractVersion: "platform-lookup-v2",
        query,
        request: {
          contentLanguageCode: body.contentLanguageCode ?? "nl",
          translationTargetLanguageCode:
            body.translationTargetLanguageCode ?? null,
          cardTypeId: body.cardTypeId ?? "word-to-definition",
          intent: "dictionary-lookup",
        },
        groups,
        ...(isLibrarySearch
          ? {
              librarySearch: {
                totalGroups: groups.length,
                matchingEntryIds: matchingEntries.map((entry) => entry.id),
              },
            }
          : {}),
        page: { selectedTierComplete: true, nextGroupCursor: null },
      }),
    });
    },
  );

  await page.route("**/api/platform/v1/actions", async (route: Route) => {
    const body = route.request().postDataJSON?.() ?? {};
    const entry = entries.find((item) => item.id === body.entryId);

    await route.fulfill({
      status: entry ? 200 : 404,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(entry ? { ok: true, entry } : { ok: false }),
    });
  });

  await page.route("**/rest/v1/**", restHandler);
  await installCurrentTrainingCardFixture(page, {
    sessionId: "training-session-fixture",
    resolveGroup: entryId => {
      const entry = entries.find(candidate => candidate.id === entryId);
      return entry ? buildLookupGroup(entry) : undefined;
    },
  });

  // Bypass OTP auth flow for browser automation by installing a fake Supabase session.
  // The app only reads the session via supabase.auth.getSession() (localStorage), so no network is needed.
  await installSupabaseSession(page, buildFakeSupabaseSession(userSession));

  await page.goto("/");
}

async function startPreparedTrainingSession(page: Page) {
  const startButton = page.getByRole("button", {
    name: /^(?:Start training|Training starten|Начать тренировку)$/,
  });
  const cardHeading = page.getByRole("heading", { name: /huis/i });
  await expect
    .poll(
      async () =>
        (await startButton.isVisible()) || (await cardHeading.isVisible()),
    )
    .toBe(true);
  if (await startButton.isVisible()) {
    await expect(startButton).toBeEnabled();
    await startButton.click();
  }
  await expect(cardHeading).toBeVisible();
}

test("training flow preserves the answer while word details open @pilot", async ({
  page,
}) => {
  const recentHistoryRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/rpc/get_recent_training_history")) {
      recentHistoryRequests.push(request.url());
    }
  });
  await setupAuthenticatedTrainingPage(page);
  await startPreparedTrainingSession(page);
  expect(recentHistoryRequests).toEqual([]);

  // Reveal the answer, then open the current word through the shared details
  // action. Linked-word navigation belonged to the removed legacy renderer.
  await page
    .getByRole("button", {
      name: /Show answer|Toon antwoord|Показать ответ/i,
    })
    .click();
  const trainingCard = page.getByRole("region", { name: "Next training card" });
  await expect(trainingCard).toContainText("Een gebouw waar mensen wonen.");
  await page.getByTestId("training-sense-card-stage").locator('[data-onboarding="details"]').click();

  // The shared action opens Word details without changing the active card.
  const drawer = page.getByRole("dialog", { name: "Word details" });
  await expect(drawer).toBeVisible();
  await expect(
    drawer.getByRole("heading", { level: 2, name: /huis/i })
  ).toBeVisible();
  await expect(trainingCard).toContainText("Een gebouw waar mensen wonen.");
  await expect(page.getByRole("button", { name: "Recent" })).toHaveCount(0);
  // This fixture uses the default English interface, not its Dutch study language.
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toBeHidden();

  expect(recentHistoryRequests).toEqual([]);
});

test("the Library dictionary search surface renders @pilot", async ({ page }) => {
  await setupAuthenticatedTrainingPage(page);
  await startPreparedTrainingSession(page);

  await page.getByRole("button", { name: /Library|Bibliotheek/ }).first().click();
  await expect(
    page.getByRole("heading", { level: 1, name: /Library|Bibliotheek/ }),
  ).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Search words", exact: true })).toBeVisible();
  await expect(
    page.getByText("Dutch · All dictionaries"),
  ).toBeVisible();
  await page.getByRole("textbox", { name: "Search words", exact: true }).fill("huis");
  const headwordResult = page.getByTestId(
    "library-headword-group-group-word-1",
  );
  await expect(headwordResult).toBeVisible();
  await expect(headwordResult).toContainText("huis");
  await expect(page.getByText("Dutch · All dictionaries")).toBeVisible();
  // Category search keeps the full count as its accessible name while the
  // visible caption remains compact.
  const countTrigger = page.getByRole("button", {name: "1 article · 1 meaning", exact: true});
  await expect(countTrigger.getByRole("status")).toHaveText("1 article");
  await countTrigger.click();
  await expect(page.getByRole("menu", {name: "1 article · 1 meaning", exact: true})
    .getByText("1 article · 1 meaning", {exact: true})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(headwordResult).toContainText("1 meaning");
  await headwordResult.click();
  await expect(page.getByText("Een gebouw waar mensen wonen.").first()).toBeVisible();
});

test("the Library dictionary search surface renders on mobile @pilot", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupAuthenticatedTrainingPage(page);
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("button", { name: "Library", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: /Library|Bibliotheek/ }),
  ).toBeVisible();
  await page.getByRole("textbox", { name: "Search words", exact: true }).fill("huis");
  await expect(
    page.getByTestId("library-headword-group-group-word-1"),
  ).toBeVisible();
});
