import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { gateFurnitureEntry, gateSingleSenseGroup } from "../../lib/platform/fixtures/senseCardV1GateFixture";
import { createIdiomFixture, createSavedSentenceRun } from "../../tests/fsrs/knownExerciseFixtures";
import { getDbUrl, runMigrations, withTransaction } from "../../tests/fsrs/dbTestUtils";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { buildFakeSupabaseSession, installSupabaseSession } from "../utils/supabaseTestSession";

const dbUrl = getDbUrl();

for (const [family, scenario] of [
  ["idiom", "receipt"], ["idiom", "reload"],
  ["translation", "receipt"], ["translation", "reload"], ["translation", "pending"],
  ["idiom", "expired"], ["translation", "expired"],
] as const) {
  const reload = scenario === "reload";
  const expired = scenario === "expired";
  const pendingTranslation = scenario === "pending";
  test(`@pilot ${family} successor: ${scenario}`, async ({ page }) => {
    test.skip(!dbUrl, "Requires an isolated FSRS test database");
    const pool = new Pool({ connectionString: dbUrl });
    try {
      await runMigrations(pool);
      await withTransaction(pool, async client => {
        const userId = randomUUID();
        const sentence = family === "translation";
        const saved = sentence ? await createSavedSentenceRun(client, userId) : null;
        const fixtures = saved?.fixtures ?? [await createIdiomFixture(client, userId), await createIdiomFixture(client, userId)];
        await client.query("select set_config('request.jwt.claim.sub',$1,true)", [userId]);

        // The browser exercises the real Training screen, localStorage and
        // Web Locks. Only auth/content and the HTTP-to-RPC transport are fixtures.
        // All grade, order, reservation and promotion decisions run in Postgres.
        let scheduled: Promise<unknown> = Promise.resolve();
        const rpc = (role: "authenticated" | "service_role", sql: string, args: unknown[]) => {
          const response = scheduled.then(async () => {
            await client.query("select set_config('request.jwt.claim.role',$1,true)", [role]);
            await client.query(`set local role ${role}`);
            try { return (await client.query(sql, args)).rows[0].value; }
            finally { await client.query("reset role"); }
          });
          scheduled = response.catch(() => undefined);
          return response;
        };
        const sessionId: string = saved?.sessionId ?? (await rpc("authenticated",
          "select public.start_platform_v2_idiom_training_session($1,'direct','2',$2) value", [userId, randomUUID()])).sessionId;
        const head = await rpc("authenticated",
          `select read_platform_v2_${family}_training_session_next($1,$2) value`, [userId, sessionId]);
        const firstIndex = fixtures.findIndex(fixture => fixture.targetId === head.targetId);
        expect(firstIndex).toBeGreaterThanOrEqual(0);
        const sources = sentence ? ["Zij leest een boek.", "Morgen gaat hij naar school."]
          : ["De knoop doorhakken", "De spijker op zijn kop slaan"];
        const prompts = sentence ? ["Она читает книгу.", "Завтра он пойдёт в школу."] : sources;
        const firstPrompt = prompts[firstIndex];
        const nextPrompt = prompts[1 - firstIndex];

        if (expired) await page.clock.install();
        await setupAuthenticatedTrainingAttributionPage(page, 0, { userId, deferNavigation: true });
        await installSupabaseSession(page, buildFakeSupabaseSession({ id: userId, email: "exercise@example.test" }));
        const ownerId = randomUUID();
        await page.addInitScript(({ userId, sessionId, ownerId, sentence }) => {
          const key = `2000nl:training-session:${userId}`;
          if (sessionStorage.getItem("exercise-fixture-installed")) return;
          sessionStorage.setItem("exercise-fixture-installed", "true");
          sessionStorage.setItem("2000nl:training-session-owner", ownerId);
          localStorage.setItem(key, JSON.stringify({
            userId, sessionId, ownerId, family: sentence ? "sentence" : "idiom", languageCode: "nl",
            listId: null, listType: null, scenarioId: "understanding", modes: ["word-to-definition"],
            cardFilter: "both", newReviewRatio: 50, focusFilter: {}, sessionSize: 2,
          }));
        }, { userId, sessionId, ownerId, sentence });

        await page.route(`**/rpc/read_platform_v2_${family}_training_session_snapshot`, async route => {
          await route.fulfill({ json: await rpc("authenticated",
            `select read_platform_v2_${family}_training_session_snapshot($1,$2) value`, [userId, sessionId]) });
        });
        let selections = 0;
        await page.route(`**/rpc/read_platform_v2_${family}_training_session_next`, async route => {
          selections++;
          await route.fulfill({ json: await rpc("authenticated",
            `select read_platform_v2_${family}_training_session_next($1,$2) value`, [userId, sessionId]) });
        });
        await page.route(`**/rpc/reserve_next_${family}_training_card_v1`, async route => {
          const { p_current_target_id } = route.request().postDataJSON();
          const value = await rpc("authenticated",
            `select reserve_next_${family}_training_card_v1($1,$2,$3) value`, [userId, sessionId, p_current_target_id]);
          await route.fulfill({ body: JSON.stringify(value), contentType: "application/json" });
        });
        const acknowledged: string[] = [];
        let promoted = 0;
        await page.route("**/api/platform/v2/training/current-card", async route => {
          const body = route.request().postDataJSON();
          const params = [userId, body.sessionId, body.entryId, body.cardTypeId, body.sourceVersion,
            body.stateRevision, body.targetId, body.direction];
          const value = body.operation === "promote-next"
            ? await rpc("authenticated", `select promote_next_${family}_training_card_v1($1,$2,$3,$4,$5,$6,$7,$8,$9) value`, [...params, body.permitId])
            : await rpc("authenticated", "select acknowledge_current_training_card_v1($1,$2,$3,$4,$5,$6,$7,$8) value", params);
          if (body.operation === "promote-next") promoted++;
          if (body.operation === "acknowledge") acknowledged.push(body.targetId);
          await route.fulfill({ json: value });
        });
        let translationReady = false;
        if (expired && sentence) {
          await page.route("**/api/platform/translation", route => {
            translationReady = true;
            return route.fulfill({ json: { status: "ready" } });
          });
        }
        if (pendingTranslation) {
          await page.route("**/api/platform/translation", route => route.fulfill({ json: { status: "pending" } }));
        }
        await page.route("**/api/platform/v2/lookup", async route => {
          const body = route.request().postDataJSON();
          const index = fixtures.findIndex(fixture => fixture.entryId === body.entryId);
          if (index < 0) return route.fallback();
          const fixture = fixtures[index];
          const awaiting = pendingTranslation && index !== firstIndex;
          const entry = {
            ...gateFurnitureEntry, entryId: fixture.entryId, sourceVersion: 1,
            translation: null, summaryContentNodeId: null,
            // The whole entry can need translations even when this example is ready.
            capabilities: sentence && !reload && !translationReady && index !== firstIndex ? [{
              actionId: "request-translation", elementId: "translate-sentence",
              messageKey: "senseCard.translation.request", targetLanguageCode: "ru",
              target: { kind: "entry", entryId: fixture.entryId, contentRevision: gateFurnitureEntry.contentRevision },
            }] : [],
            contentNodes: [{
              contentNodeId: fixture.contentNodeId, parentContentNodeId: null, kind: sentence ? "example" : "idiom",
              text: sources[index], order: 0, sourceTextFingerprint: fixture.sourceTextFingerprint,
              translations: sentence && !awaiting ? [{
                translationId: randomUUID(), targetLanguageCode: "ru", status: "ready", text: prompts[index],
                sourceTextFingerprint: fixture.sourceTextFingerprint, translationPolicyVersion: "fixture-v1",
              }] : [],
            }, ...(!sentence ? [{
              contentNodeId: randomUUID(), parentContentNodeId: fixture.contentNodeId, kind: "idiom-explanation",
              text: "Een verklaring", order: 1, sourceTextFingerprint: "fixture-explanation", translations: [],
            }] : [])],
          };
          await route.fulfill({ json: {
            contractVersion: "platform-lookup-v2", query: fixture.entryId,
            request: { contentLanguageCode: "nl", translationTargetLanguageCode: null, cardTypeId: "word-to-definition", intent: "dictionary-lookup" },
            groups: [{ ...gateSingleSenseGroup, entries: [entry] }],
            page: { selectedTierComplete: true, nextGroupCursor: null },
          } });
        });

        let connectionRestored = false;
        const attempts: string[] = [];
        const outcomes: string[] = [];
        let releaseFirst!: () => void;
        const firstBlocked = new Promise<void>(resolve => { releaseFirst = resolve; });
        const submit = (body: { clientEventId: string; reviewResult: string; target: { targetId: string; stateRevision: string; direction: string } }) =>
          rpc("service_role",
            `select perform_platform_v2_${family}_exercise_action_as_principal_v1($1,$2,$3,$4,$5,$6,$7,null::jsonb) value`,
            [userId, body.target.targetId, body.target.stateRevision, body.reviewResult, body.clientEventId, body.target.direction, sessionId]);
        let firstGrade: Parameters<typeof submit>[0] | undefined;
        let firstReceipt: Awaited<ReturnType<typeof submit>>;
        await page.route("**/api/platform/v2/actions", async route => {
          const body = route.request().postDataJSON();
          if (body.actionId !== "review-exercise") return route.fallback();
          attempts.push(body.clientEventId);
          if (expired && attempts.length > 1 && !connectionRestored) return route.abort("internetdisconnected");
          if (attempts.length === 1) {
            firstGrade = body;
            await firstBlocked;
            if (reload || expired || !firstReceipt) {
              await route.abort().catch(() => undefined);
              return;
            }
          }
          const result = attempts.length === 1 ? firstReceipt : await submit(body);
          outcomes.push(result.status);
          await route.fulfill({ json: {
            contractVersion: "platform-action-v2", actionId: "review-exercise", clientEventId: body.clientEventId,
            accepted: true, exercise: { targetId: result.targetId, targetKey: result.targetKey, family: result.family,
              direction: result.direction, state: result.state },
          } });
        });
        const assistantPosts: unknown[] = [];
        if (scenario === "receipt") {
          await page.route("**/api/library/card-assistant", async route => {
            if (route.request().method() === "GET") return route.fulfill({ json: { userId, allowed: true } });
            if (route.request().method() !== "POST") return route.fallback();
            assistantPosts.push(route.request().postDataJSON());
            return route.fulfill({ json: { mode: "provider", message: "Here is an explanation.", suggestions: [] } });
          });
        }
        const eventCount = async () => (await client.query(
          "select count(*)::int as count from public.user_training_exercise_action_events where user_id=$1", [userId],
        )).rows[0].count;

        try {
          const prepared = page.waitForResponse(response => response.url().endsWith("/api/platform/v2/lookup") &&
            response.request().postDataJSON()?.entryId === fixtures[1 - firstIndex].entryId);
          void prepared.catch(() => undefined);
          await page.goto("/");
          await expect(page.getByText(firstPrompt, { exact: true }).first()).toBeVisible();
          await prepared;
          await page.getByRole("button", { name: "Show answer", exact: true }).click();
          await page.getByRole("button", { name: "Good", exact: true }).click();

          if (pendingTranslation) {
            await expect(page.getByRole("button", { name: "Good", exact: true })).toBeDisabled();
            await expect(page.getByText(nextPrompt, { exact: true })).toHaveCount(0);
          } else {
            await expect(page.getByText(nextPrompt, { exact: true }).first()).toBeVisible({ timeout: 2_000 });
          }
          await expect.poll(() => attempts.length).toBe(1);
          expect(promoted).toBe(0);
          expect(await eventCount()).toBe(0);
          const showAnswer = page.getByRole("button", { name: "Show answer", exact: true });
          const panel = page.locator("#global-assistant-panel");
          const composer = panel.getByRole("textbox", { name: "Message to the assistant" });
          const send = panel.getByRole("button", { name: "Send", exact: true });
          const question = "Explain this exercise";
          if (scenario === "receipt") {
            await expect(showAnswer).toBeDisabled();
            await page.locator('[data-training-session-header] [data-tour="global-assistant"]:visible').click();
            await composer.fill(question);
            await composer.press("Enter");
            await expect(composer).toHaveValue(question);
            expect(assistantPosts).toHaveLength(0);
          }
          const first = firstGrade!;
          firstReceipt = await submit(first);
          expect(firstReceipt).toMatchObject({ status: "accepted" });
          if (expired) {
            const before = selections;
            await page.clock.fastForward(121_000);
            await expect(page.getByRole("button", { name: /^(Retry|Try again)$/ })).toBeVisible();
            await client.query("select set_config('training.test_reference_now', $1, true)",
              [await page.evaluate(() => new Date().toISOString())]);
            expect(selections).toBe(before);
            connectionRestored = true;
            releaseFirst(); // The response was lost after the server committed.
            await expect.poll(() => outcomes).toEqual(["duplicate"]);
            await expect.poll(() => selections).toBeGreaterThan(before);
            await expect.poll(() => acknowledged).toContain(fixtures[1 - firstIndex].targetId);
            expect(promoted).toBe(0);
          } else if (reload) {
            // A new page must replay the command when the original response is lost.
            await page.reload({ waitUntil: "domcontentloaded" });
            releaseFirst();
            await expect.poll(() => outcomes).toEqual(["duplicate"]);
          } else if (pendingTranslation) {
            releaseFirst();
            await expect(page.getByRole("region", {name:"Translation is being prepared…"}).locator("[data-translation-loading]")).toBeVisible();
            expect(promoted).toBe(0);
            expect(outcomes).toEqual(["accepted"]);
          } else {
            releaseFirst();
            await expect.poll(() => promoted).toBe(1);
            expect(outcomes).toEqual(["accepted"]);
            await expect(showAnswer).toBeEnabled();
          }
          if (scenario === "receipt") {
            await expect(panel).toBeVisible();
            await expect(showAnswer).toBeVisible();
            await expect(composer).toHaveValue(question);
            await expect(send).toBeEnabled();
            expect(assistantPosts).toHaveLength(0);
            await composer.press("Enter");
            await expect(panel.getByText("Here is an explanation.", { exact: true })).toBeVisible();
            expect(assistantPosts).toHaveLength(1);
            expect(assistantPosts[0]).toMatchObject({
              question,
              screenContext: { entryId: fixtures[1 - firstIndex].entryId, cardSide: "front" },
            });
            expect(assistantPosts[0]).not.toHaveProperty("screenContext.exercise.answer");
            const hiddenAnswer = sentence ? sources[1 - firstIndex] : "Een verklaring";
            expect(JSON.stringify(assistantPosts[0])).not.toContain(hiddenAnswer);
          }
          if (!pendingTranslation) await expect(page.getByText(nextPrompt, { exact: true }).first()).toBeVisible();
          await expect.poll(() => page.evaluate(key => {
            const saved = localStorage.getItem(key);
            return saved ? JSON.parse(saved).pending.length : 0;
          }, `2000nl.training.pending-grade:${userId}:${family}`)).toBe(0);
          expect(attempts.every(id => id === first.clientEventId)).toBe(true);
          expect(await eventCount()).toBe(1);
          if (expired) {
            await page.getByRole("button", { name: "Show answer", exact: true }).click();
            await page.getByRole("button", { name: "Good", exact: true }).click();
            await expect.poll(() => outcomes).toEqual(["duplicate", "accepted"]);
            expect(attempts.at(-1)).not.toBe(first.clientEventId);
            expect(await eventCount()).toBe(2);
          }
        } finally {
          releaseFirst();
          // The last grade can trigger another selection before the page closes.
          await page.unrouteAll({ behavior: "wait" });
        }
      });
    } finally {
      await pool.end();
    }
  });
}
