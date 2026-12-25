import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CollectionWord, SaveProgress } from "@/components/guest/CollectionCards";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { readGuestTranslationLanguage } from "@/lib/guest/translationPreference";
import { CardTranslationLanguagesProvider } from "@/components/practice/article/AdditionalCardTranslation";

vi.mock("@/lib/i18n/useInterfaceLanguage", () => ({ useInterfaceLanguage: () => "en" }));

const card = { id: "public-card", word: "markt", definition: "Een plek om te kopen.", example: "Op de markt." };
const topic = {
  slug: "market", title: "Market", language: "nl", count: 39, level: "A1", gamesAvailable: true,
  completed: 5, started: 5, startedToday: 5, card,
  allowance: { limit: 20, used: 5, remaining: 15, resetsAt: "2026-12-26T04:00:00Z" },
};

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("published text uses the ordinary meaning card and only loads media on request", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const advance = vi.fn();
  const view = (revealed: boolean) => (
    <CardTranslationLanguagesProvider primary="en" secondary="ru">
      <CollectionWord topic={topic} card={card} revealed={revealed} busy={false} advance={advance} close={vi.fn()} />
    </CardTranslationLanguagesProvider>
  );
  const { rerender } = render(view(false));
  expect(screen.getByTestId("training-session-name")).toHaveTextContent(topic.title);
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "5");
  expect(screen.getByTestId("training-face-scroll")).toHaveTextContent(card.example);
  expect(screen.getByText(card.definition).closest('[aria-hidden="true"]')).not.toBeNull();
  expect(screen.getByTestId("guest-play-word")).toBeEnabled();
  expect(screen.queryByTestId("guest-translate")).toBeNull();
  const reveal = screen.getByRole("button", { name: "Show answer" });
  expect(reveal).toHaveAttribute("aria-keyshortcuts", "Space ArrowRight");
  await waitFor(() => expect(screen.getByTestId("training-sense-card-stage")).toHaveFocus());
  fireEvent.click(reveal);
  expect(advance).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId("training-answer-scroll")).toBeNull();

  rerender(view(true));
  expect(screen.getByText(card.definition).closest('[aria-hidden="true"]')).toBeNull();
  expect(screen.getAllByText(card.example)).toHaveLength(1);
  expect(screen.queryByTestId("training-answer-header-actions")).toBeNull();
  expect(screen.getByTestId("guest-translate")).toHaveTextContent("Translate");
  expect(screen.getByTestId("guest-play-word")).toBeEnabled();
  const learn = screen.getByRole("button", { name: "Learn" });
  expect(learn).toHaveFocus();
  fireEvent.keyDown(learn, { key: " " });
  fireEvent.keyDown(learn, { key: "ArrowRight", repeat: true });
  expect(advance).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(learn, { key: "Enter" });
  expect(advance).toHaveBeenCalledTimes(2);
  expect(fetcher).not.toHaveBeenCalled();
});

test("reading, waiting and exiting do not learn a word", () => {
  const advance = vi.fn();
  const close = vi.fn();
  const view = (busy: boolean) => (
    <CollectionWord topic={topic} card={card} revealed={false} busy={busy} advance={advance} close={close} />
  );
  const { rerender } = render(view(false));
  fireEvent.keyDown(screen.getByTestId("training-face-scroll"), { key: " " });
  expect(advance).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: " " });
  expect(advance).toHaveBeenCalledTimes(1);
  rerender(view(true));
  expect(screen.getByRole("button", { name: "Show answer" })).toBeDisabled();
  fireEvent.keyDown(window, { key: "ArrowRight" });
  fireEvent.keyDown(screen.getByTestId("training-sense-card-stage"), { key: "Escape" });
  expect(close).not.toHaveBeenCalled();
  rerender(view(false));
  fireEvent.keyDown(screen.getByTestId("training-sense-card-stage"), { key: "Escape" });
  expect(close).toHaveBeenCalledTimes(1);
  expect(advance).toHaveBeenCalledTimes(1);
});

test("the optional save card takes focus and Escape dismisses without opting in", () => {
  const skip = vi.fn();
  const login = vi.fn();
  const { rerender } = render(<SaveProgress topic={topic} skip={skip} login={login} />);
  const prompt = screen.getByRole("region", { name: "Save your progress?" });
  expect(prompt).toHaveFocus();
  fireEvent.keyDown(prompt, { key: "Escape" });
  expect(skip).toHaveBeenCalledTimes(1);
  expect(login).not.toHaveBeenCalled();
  rerender(<SaveProgress topic={topic} skip={skip} login={login} signedIn busy />);
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  fireEvent.keyDown(prompt, { key: "Escape" });
  expect(skip).toHaveBeenCalledTimes(1);
});

function setupDialog() {
  vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (this: HTMLDialogElement) {
    this.open = true;
  });
  vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(function (this: HTMLDialogElement) {
    this.open = false;
  });
}

test("cancelling preserves the card and selection persists after an explicit confirmation", async () => {
  setupDialog();
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["ru-RU", "en"]);
  const advance = vi.fn();
  const close = vi.fn();
  const fetcher = vi.fn(async () => Response.json({
    word: "рынок", definition: "Место для покупок.", example: "На рынке.",
  }));
  vi.stubGlobal("fetch", fetcher);
  const props = { topic, card, revealed: true, busy: false, advance, close };
  const { rerender } = render(<CollectionWord {...props} />);

  const translate = screen.getByTestId("guest-translate");
  translate.focus();
  fireEvent.click(translate);
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByRole("button", { name: "Russian" })).toHaveFocus();
  expect(readGuestTranslationLanguage()).toBeNull();
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(translate).toHaveFocus();
  expect(fetcher).not.toHaveBeenCalled();

  fireEvent.click(translate);
  fireEvent.click(screen.getByRole("button", { name: "Show translation" }));
  expect(await screen.findByText("рынок")).toHaveAttribute("lang", "ru");
  expect(screen.getByText("Место для покупок.")).toHaveAttribute("lang", "ru");
  expect(screen.getByText("На рынке.")).toHaveAttribute("lang", "ru");
  expect(readGuestTranslationLanguage()).toBe("ru");
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    "/api/guest/market/media?cardId=public-card&language=ru", expect.objectContaining({signal: expect.any(AbortSignal)}),
  );

  fireEvent.click(translate);
  await waitFor(() => expect(screen.queryByText("рынок")).toBeNull());
  fireEvent.click(translate);
  expect(await screen.findByText("рынок")).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);

  rerender(<CollectionWord {...props} card={{ ...card, id: "another-card" }} revealed={false} />);
  expect(screen.queryByTestId("guest-translate")).toBeNull();
  expect(screen.queryByText("рынок")).toBeNull();
  rerender(<CollectionWord {...props} card={{ ...card, id: "another-card" }} />);
  expect(screen.getByTestId("guest-translate")).not.toHaveTextContent("Translate");
  fireEvent.click(screen.getByTestId("guest-translate"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await screen.findByText("рынок")).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(advance).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

test("matching source locale opens search directly and language changes keep interface and card", async () => {
  setupDialog();
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["nl-NL", "en"]);
  const fetcher = vi.fn(async (url: string) => url.endsWith("=en")
    ? Response.json({ word: "market", definition: null, example: null })
    : new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetcher);
  render(<CollectionWord topic={topic} card={card} revealed busy={false} advance={vi.fn()} close={vi.fn()} />);

  fireEvent.click(screen.getByTestId("guest-translate"));
  const search = screen.getByRole("searchbox", { name: "Search languages" });
  expect(search).toHaveFocus();
  expect(screen.queryByRole("button", { name: "Show translation" })).toBeNull();
  fireEvent.change(search, { target: { value: "Dutch" } });
  expect(screen.queryByRole("button", { name: /^Dutch(?: Nederlands)?$/i })).toBeNull();
  fireEvent.change(search, { target: { value: "English" } });
  fireEvent.click(screen.getByRole("button", { name: "English" }));
  expect(await screen.findByText("market")).toHaveAttribute("lang", "en");
  fireEvent.click(screen.getByTestId("guest-translation-language"));
  fireEvent.click(screen.getByRole("button", { name: /Russian/ }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(await screen.findByText(getInterfaceCatalog("en").features.guestCollection.translationUnavailable)).toBeVisible();
  expect(screen.queryByText("market")).toBeNull();
  expect(screen.getByRole("button", { name: "Learn" })).toBeVisible();
  expect(readGuestTranslationLanguage()).toBe("ru");
});

test("plays only the published word before and after reveal and supports repeat playback", async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  const advance = vi.fn();
  const props = { topic, card, revealed: false, busy: false, advance, close: vi.fn() };
  const { rerender, unmount } = render(<CollectionWord {...props} />);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Play audio" })); });
  const player = play.mock.instances[0] as HTMLAudioElement;
  expect(player.getAttribute("src")).toBe("/api/guest/market/media?cardId=public-card");
  player.currentTime = 0.1;
  rerender(<CollectionWord {...props} revealed />);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Play audio" })); });
  expect(player.currentTime).toBe(0);
  expect(play.mock.instances).toEqual([player, player]);
  expect(screen.getAllByRole("button", { name: "Play audio" })).toHaveLength(1);
  expect(advance).not.toHaveBeenCalled();
  unmount();
  expect(pause).toHaveBeenCalled();
});
