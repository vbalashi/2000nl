import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CollectionGames } from "@/components/guest/CollectionGames";
import text from "@/app/games/en.json";
import copy from "@/app/games/storage.en.json";

const interfacePreference = vi.hoisted(() => ({ language: "en" }));
vi.mock("@/lib/i18n/useInterfaceLanguage", () => ({
  useInterfaceLanguage: () => interfacePreference.language,
}));

beforeEach(() => {
  interfacePreference.language = "en";
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-25T03:59:59Z"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function batch(used: number) {
  return Response.json({
    completed: used,
    allowance: { limit: 20, used, remaining: 20 - used, resetsAt: "2026-12-25T04:00:00Z" },
    choices: used === 20 ? null : ["markt", "winkel", "plein"],
    questions: used === 20 ? null : [{ id: "one", word: "markt", definition: "Een plek om te kopen." }],
  });
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
async function advance(ms = 0) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

async function openGames(fetcher: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("fetch", fetcher);
  const login = vi.fn();
  const view = render(<CollectionGames slug="market" title="Market" close={vi.fn()} login={login} />);
  await advance();
  return { ...view, login };
}

test("the day boundary enables the next round without replacing results or charging corrections", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(batch(19)).mockResolvedValueOnce(batch(20))
    .mockResolvedValueOnce(batch(0));
  await openGames(fetcher);
  click("plein");
  await advance();
  click(text.result);
  expect(screen.getByText(text.roundDone)).toBeVisible();
  expect(screen.getByText(new RegExp(copy.limit))).toBeVisible();
  expect(screen.queryByRole("button", { name: text.nextRound })).toBeNull();

  await advance(1_000);
  expect(screen.getByText(text.roundDone)).toBeVisible();
  expect(screen.queryByText(new RegExp(copy.limit))).toBeNull();
  expect(screen.getByRole("button", { name: text.nextRound })).toBeEnabled();
  click(new RegExp(copy.review));
  click("markt");
  click(text.result);
  expect(screen.getByText(text.retryDone)).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);
  click(text.nextRound);
  await advance();
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(screen.getByTestId("game-card")).toBeVisible();
});

test("the exhausted entry waits for Start after reset instead of launching a game", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(batch(20)).mockResolvedValueOnce(batch(0));
  await openGames(fetcher);
  expect(screen.getByText(copy.limit)).toBeVisible();
  await advance(1_000);
  expect(screen.queryByText(copy.limit)).toBeNull();
  expect(screen.queryByTestId("game-card")).toBeNull();
  expect(fetcher).toHaveBeenCalledOnce();
  click(text.start);
  await advance();
  expect(screen.getByTestId("game-card")).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test.each([401, 409])("a late %i on a keepalive answer cannot redirect or restart a closed round", async status => {
  let respond!: (response: Response) => void;
  const delayed = new Promise<Response>(resolve => { respond = resolve; });
  const fetcher = vi.fn().mockResolvedValueOnce(batch(19)).mockReturnValueOnce(delayed);
  const { login, unmount } = await openGames(fetcher);
  click("markt");
  const request = fetcher.mock.calls[1][1];
  expect(request).toMatchObject({ method: "POST", keepalive: true });
  unmount();
  expect(request.signal.aborted).toBe(false);
  respond(new Response(null, { status }));
  await advance();
  expect(login).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test("an active round still follows the live guest gate", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(batch(19)).mockResolvedValueOnce(new Response(null, { status: 401 }));
  const { login } = await openGames(fetcher);
  click("markt");
  await advance();
  expect(login).toHaveBeenCalledOnce();
});

test.each([
  { language: "nl", task: "Kies het woord dat bij de definitie past", results: "Resultaten bekijken", summary: "Resultaten van de ronde" },
  { language: "ar", task: "اختر الكلمة التي تطابق التعريف", results: "عرض النتائج", summary: "نتائج الجولة" },
])("guest questions and results use the $language interface locale", async ({ language, task, results, summary }) => {
  interfacePreference.language = language;
  const fetcher = vi.fn().mockResolvedValueOnce(batch(19)).mockResolvedValueOnce(batch(20));
  await openGames(fetcher);
  expect(screen.getByRole("heading", { name: task })).toBeVisible();
  expect(screen.getAllByText("Een plek om te kopen.").some(element => element.closest("[aria-hidden]") === null)).toBe(true);
  click("markt");
  await advance();
  click(results);
  expect(screen.getByText(summary)).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test("a new study day can resume play after the anonymous cookie expires", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(batch(20))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ slug: "market" }))
    .mockResolvedValueOnce(batch(0));
  const { login } = await openGames(fetcher);
  await advance(1000);
  click(text.start);
  await advance();
  expect(login).not.toHaveBeenCalled();
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    "/api/guest/market/games", "/api/guest/market/games", "/api/guest/market", "/api/guest/market/games",
  ]);
  expect(screen.getByTestId("game-card")).toBeVisible();
});

test("keyboard focus moves to Next once the guest answer is acknowledged", async () => {
  let finish!: (response: Response) => void;
  const fetcher = vi.fn().mockResolvedValueOnce(batch(19))
    .mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
  await openGames(fetcher);
  click("markt");
  expect(screen.getByTestId("game-next")).toBeDisabled();
  finish(batch(20));
  await advance();
  expect(screen.getByTestId("game-next")).toHaveFocus();
});
