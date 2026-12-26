import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { JourneyProvider } from "@/lib/analytics/JourneyProvider";
import { CollectionEntry } from "@/components/guest/CollectionEntry";
import { markGuestTranslationPrompted } from "@/lib/guest/translationPreference";
import { goBackFrom } from "./support/trainingBack";

vi.mock("@/lib/i18n/useInterfaceLanguage", () => ({ useInterfaceLanguage: () => "en" }));

afterEach(async () => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  await waitFor(() => expect(history.state?.__backLayer).toBeUndefined());
  history.replaceState({}, "", "/");
});

function openCollection(completed = 0, delay?: Promise<void>, signals?: string[]) {
  history.replaceState({}, "", "/collections/market");
  markGuestTranslationPrompted();
  const write = vi.fn();
  const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url === "/api/analytics/journey") {
      signals?.push(new Headers(init.headers).get("x-journey-event")!);
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("&kind=details")) return Response.json({});
    if (init.method === "POST") {
      if (signals) expect(new Headers(init.headers).get("x-journey-ticket")).toBe("test");
      write(JSON.parse(String(init.body)));
      await delay;
      completed++;
    }
    if (url.endsWith("/games")) {
      return Response.json({
        completed: 0, allowance: null, choices: ["markt", "winkel", "plein"],
        questions: [{ id: "game-1", word: "markt", definition: "Een plek om te kopen." }],
      });
    }
    return Response.json({
      slug: "market", title: "Market", language: "nl", level: "A1", count: 39, gamesAvailable: true,
      completed, started: completed, startedToday: completed,
      allowance: { limit: 20, used: completed, remaining: 20 - completed, resetsAt },
      card: completed === 20 ? null : { id: "item-" + completed, word: "woord " + (completed + 1), definition: "uitleg", example: null },
    });
  }));
  render(<JourneyProvider ticket={signals ? "test" : undefined}><CollectionEntry slug="market" /></JourneyProvider>);
  return write;
}

async function exitToOverview(label: string) {
  await goBackFrom(1);
  expect(await screen.findByText(label)).toBeVisible();
  expect(history.state?.__backLayer).toBeUndefined();
  expect(location.pathname).toBe("/collections/market");
}

async function learnNext() {
  fireEvent.click(await screen.findByText("Continue training"));
  fireEvent.click(await screen.findByText("Show answer"));
  fireEvent.click(await screen.findByText("Learn"));
}

test("Back on the first word exits the session in one step without learning", async () => {
  const write = openCollection();
  fireEvent.click(await screen.findByText("Start training"));
  await screen.findByText("Show answer");
  await exitToOverview("Start training");
  expect(write).not.toHaveBeenCalled();
});

test("Back during Learn keeps the pending card, then dismisses the fifth-word prompt to word six", async () => {
  let accept!: () => void;
  const delayed = new Promise<void>(resolve => { accept = resolve; });
  const write = openCollection(4, delayed);
  await learnNext();
  expect(write).toHaveBeenCalledWith({ step: 5, cardId: "item-4", rating: 0 });
  await goBackFrom(1);
  expect(screen.getByRole("button", { name: "Learn" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Settings" })).toBeDisabled();
  expect(screen.queryByText("Continue training")).toBeNull();
  accept();
  await screen.findByText("Save your progress?");
  await goBackFrom(1);
  expect(await screen.findByTestId("training-face-scroll")).toHaveTextContent("woord 6");
  await exitToOverview("Continue training");
  expect(write).toHaveBeenCalledOnce();
});

test("Back after fifteen accepted words exits without starting the last five", async () => {
  const write = openCollection(14);
  await learnNext();
  await screen.findByRole("button", { name: "Another 5 cards" });
  await exitToOverview("Start training");
  expect(write).toHaveBeenCalledOnce();
});

test("a guest game has one Back step to training without spending a question", async () => {
  const write = openCollection();
  await screen.findByText("Start training");
  fireEvent.click(screen.getAllByRole("button", { name: "Games" })[0]);
  await screen.findByTestId("games-session");
  await exitToOverview("Start training");
  expect(write).not.toHaveBeenCalled();
});

test("guest progress survives focus refresh and distinguishes the fifth card from the daily limit", async () => {
  const signals: string[] = [];
  const write = openCollection(4, undefined, signals);
  await screen.findByText("Continue training");
  fireEvent.focus(window);
  await waitFor(() => expect(screen.getByText("Continue training").closest("button")).toBeEnabled());
  await learnNext();
  await screen.findByText("Save your progress?");
  await goBackFrom(1);
  await screen.findByText("Show answer");
  expect(signals).toEqual(["app_opened:other", "guest_opened", "guest_action:start", "guest_training_started",
    "guest_action:show_answer", "guest_action:learn", "guest_prompt_shown", "guest_action:prompt_back"]);
  expect(write).toHaveBeenCalledOnce();
  await exitToOverview("Continue training");
});

test("card twenty shows the daily limit without a false Premium impression", async () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  const signals: string[] = [];
  const write = openCollection(19, undefined, signals);
  await learnNext();
  await screen.findByText("That’s all for today");
  expect(signals).toContain("daily_limit_viewed:guest");
  expect(signals).not.toContain("premium_offer_viewed:guest");
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ step: 20 }));
  await goBackFrom(1);
});
