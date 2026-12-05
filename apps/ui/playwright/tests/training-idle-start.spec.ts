import { expect, test } from "@playwright/test";
import { setupAuthenticatedTrainingAttributionPage } from "../support/trainingAttributionHarness";
import { buildFakeSupabaseSession, installSupabaseSession } from "../utils/supabaseTestSession";

test("Start after idle waits for the current collection and never saves the previous selection", async ({ page }) => {
  const user = { id: "40720000-0000-4000-8000-000000000001", email: "idle@example.test" };
  const initialList = "list-attribution";
  const updatedList = "list-background";
  const list = (id: string) => ({
    id, slug: id, name: id === initialList ? "Attribution list" : "Updated collection B",
    language_code: "nl", primary_language_code: "nl", is_primary: id === initialList,
    word_list_items: [{ count: 4 }],
  });

  await page.routeWebSocket("**/realtime/v1/websocket**", socket => socket.close());
  const fixture = await setupAuthenticatedTrainingAttributionPage(page, 0, {
    userId: user.id, visualProfile: "answer", deferNavigation: true,
  });
  const scopeWrites: string[] = [];
  let selectionChanged = false;
  let wakeReadStarted = false;
  let releaseWake!: () => void;
  const delayedWake = new Promise<void>(resolve => { releaseWake = resolve; });

  await page.route("**/rpc/get_enabled_curated_training_list_ids_v1", route =>
    route.fulfill({ json: [initialList, updatedList].map(id => ({ id })) }));
  await page.route("**/rpc/training_source_keys_v1", route =>
    route.fulfill({ json: [initialList, updatedList].map(id => "curated:" + id) }));
  await page.route("**/rpc/get_available_word_lists", route => {
    const rows = route.request().postDataJSON().p_list_type === "user" ? [] : [list(initialList), list(updatedList)];
    return route.fulfill({ json: rows });
  });
  await page.route("**/rpc/get_word_list_summary", route =>
    route.fulfill({ json: list(route.request().postDataJSON().p_list_id) }));
  await page.route("**/rpc/get_active_training_scope", async route => {
    if (!selectionChanged) return route.fallback();
    wakeReadStarted = true;
    await delayedWake;
    return route.fulfill({ json: {
      language_code: "nl", active_list_id: updatedList, active_list_type: "curated",
      active_scenario: "understanding", card_filter: "both", modes_enabled: ["word-to-definition"],
      new_review_ratio: 2, has_saved_scope: true, is_valid: true,
    } });
  });
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/update_active_training_scope")) {
      scopeWrites.push(request.postDataJSON().p_list_id);
    }
  });

  await installSupabaseSession(page, buildFakeSupabaseSession(user));
  await page.clock.install();
  await page.goto("/");
  const start = page.getByRole("button", { name: /^(Start training|Начать тренировку|Training starten)$/i });
  await expect(start).toBeEnabled();
  // Finish the idle safety read before changing the server's selection. Start must
  // be the first possible signal that could discover that the other tab chose B.
  const finalSafety = page.waitForResponse(response => response.url().endsWith("/get_active_training_scope"));
  await page.clock.fastForward(320_000);
  await finalSafety;

  selectionChanged = true;
  try {
    await start.click();
    await expect.poll(() => wakeReadStarted).toBe(true);
    expect(scopeWrites).toEqual([]);
    expect(fixture.requests.sessionStarts).toHaveLength(0);
  } finally {
    releaseWake();
  }
  await expect(page.getByText("Updated collection B", {exact: false}).first()).toBeVisible();
  expect(scopeWrites).toEqual([]);
  expect(fixture.requests.sessionStarts).toHaveLength(0);
  await start.click();
  await expect(page.getByTestId("training-sense-card-v2")).toBeVisible();
  expect(scopeWrites).toEqual([updatedList]);
  expect(fixture.requests.sessionStarts).toHaveLength(1);
});
