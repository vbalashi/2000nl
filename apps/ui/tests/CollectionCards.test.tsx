import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CollectionWord, SaveProgress } from "@/components/guest/CollectionCards";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { readGuestTranslationLanguage, saveGuestTranslationLanguage } from "@/lib/guest/translationPreference";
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
  sessionStorage.clear();
  setupDialog();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("published text uses the ordinary meaning card and does not request translation without a choice", async () => {
  const fetcher = vi.fn();
  stubMedia(fetcher);
  const advance = vi.fn();
  const view = (revealed: boolean) => (
    <CardTranslationLanguagesProvider primary="en" secondary="ru">
      <CollectionWord topic={topic} card={card} revealed={revealed} busy={false} advance={advance} close={vi.fn()} />
    </CardTranslationLanguagesProvider>
  );
  const { rerender } = render(view(false));
  fireEvent.click(await screen.findByRole("button", { name: "Close" }));
  expect(screen.getByTestId("training-session-name")).toHaveTextContent(topic.title);
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "5");
  expect(screen.getByTestId("training-face-scroll")).toHaveTextContent(card.example);
  expect(screen.getByText(card.definition).closest('[aria-hidden="true"]')).not.toBeNull();
  expect(screen.getByRole("button", { name: "Play audio" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Translate" })).toBeNull();
  const reveal = screen.getByRole("button", { name: "Show answer" });
  expect(reveal).toHaveAttribute("aria-keyshortcuts", "Space ArrowRight");
  await waitFor(() => expect(screen.getByTestId("training-sense-card-stage")).toHaveFocus());
  fireEvent.click(reveal);
  expect(advance).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId("training-answer-scroll")).toBeNull();

  rerender(view(true));
  expect(screen.getByText(card.definition).closest('[aria-hidden="true"]')).toBeNull();
  expect(screen.getAllByText(card.example)).toHaveLength(1);
  expect(screen.getByTestId("training-answer-header-actions")).toContainElement(screen.getByRole("button", { name: "Translate" }));
  expect(screen.getByRole("button", { name: "Play audio" })).toBeEnabled();
  const learn = screen.getByRole("button", { name: "Learn" });
  expect(learn).toHaveFocus();
  fireEvent.keyDown(learn, { key: " " });
  fireEvent.keyDown(learn, { key: "ArrowRight", repeat: true });
  expect(advance).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(learn, { key: "Enter" });
  expect(advance).toHaveBeenCalledTimes(2);
  expect(fetcher).not.toHaveBeenCalled();
});

test("uses the standard part-of-speech slot and keeps the standard scene in place across reveal", async () => {
  saveGuestTranslationLanguage("en");
  stubMedia(async () => new Response(null, { status: 404 }));
  const props = { topic, card, busy: false, advance: vi.fn(), close: vi.fn() };
  const { rerender } = render(<CollectionWord {...props} revealed={false} />);
  const label = await screen.findByTestId("training-face-part-of-speech");
  expect(label).toHaveTextContent("noun");
  const language = screen.getByTestId("guest-translation-language");
  expect(label.closest("header")).toContainElement(language);
  expect(language.closest('[data-testid="training-card-audio-corner"]')).not.toBeNull();
  const face = screen.getByTestId("training-face-scroll");
  expect(face).toHaveAttribute("data-answer", "false");
  expect(face.querySelector("figure img")).toHaveAttribute("src", "/example.webp");

  rerender(<CollectionWord {...props} revealed />);
  expect(screen.getByTestId("training-answer-scroll").querySelector("figure img")).toHaveAttribute("src", "/example.webp");
});

test("guest contextual art waits for reveal and disappears with a blank definition", async () => {
  saveGuestTranslationLanguage("en");
  stubMedia(async () => new Response(null, {status:404}), "context");
  const props = {topic,card,busy:false,advance:vi.fn(),close:vi.fn()};
  const {container,rerender} = render(<CollectionWord {...props} revealed={false}/>);
  await screen.findByTestId("training-face-part-of-speech");
  expect(container.querySelector("figure img")).toBeNull();
  rerender(<CollectionWord {...props} revealed/>);
  expect(container.querySelector("figure img")).toHaveAttribute("src", "/example.webp");
  expect(screen.getByText(card.definition).closest('[aria-hidden="true"]')).toBeNull();
  rerender(<CollectionWord {...props} card={{...card, definition:"  "}} revealed/>);
  expect(container.querySelector("figure img")).toBeNull();
});

test("reading, waiting and exiting do not learn a word", () => {
  saveGuestTranslationLanguage("en");
  stubMedia(vi.fn());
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

function stubMedia(translation: (url: string, init?: RequestInit) => unknown, status: "accept" | "context" = "accept") {
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("&kind=details")) {
      return Response.json({
        partOfSpeech: { termId: "part-of-speech.zn", messageKey: "partOfSpeech.zn", sourceValue: "zn" },
        illustration: { src: "/example.webp", provider: "owned", status },
      });
    }
    return translation(url, init);
  });
}

test("prompts before reveal and keeps the selected language across cards and topics", async () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["ru-RU", "en"]);
  const advance = vi.fn();
  const close = vi.fn();
  const fetcher = vi.fn(async () => Response.json({
    word: "рынок", definition: "Место для покупок.", example: "На рынке.",
  }));
  stubMedia(fetcher);
  const props = { topic, card, busy: false, advance, close };
  const { rerender, unmount } = render(<CollectionWord {...props} revealed={false} />);

  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByRole("button", { name: "Russian" })).toHaveFocus();
  expect(readGuestTranslationLanguage()).toBeNull();
  expect(screen.getByRole("button", { name: "Show answer" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(readGuestTranslationLanguage()).toBe("ru");
  expect(fetcher).not.toHaveBeenCalled();

  rerender(<CollectionWord {...props} revealed />);
  expect(await screen.findByText("рынок")).toHaveAttribute("lang", "ru");
  expect(screen.getByText("Место для покупок.")).toHaveAttribute("lang", "ru");
  expect(screen.getByText("На рынке.")).toHaveAttribute("lang", "ru");
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    "/api/guest/market/media?cardId=public-card&language=ru", expect.objectContaining({signal: expect.any(AbortSignal)}),
  );

  fireEvent.click(screen.getByRole("button", { name: "Hide translation" }));
  expect(screen.queryByText("рынок")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show translation" }));
  expect(await screen.findByText("рынок")).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(1);

  const nextCard = { ...card, id: "another-card" };
  rerender(<CollectionWord {...props} card={nextCard} revealed={false} />);
  expect(screen.queryByText("рынок")).toBeNull();
  rerender(<CollectionWord {...props} card={nextCard} revealed />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await screen.findByText("рынок")).toBeVisible();
  unmount();

  render(<CollectionWord {...props} topic={{ ...topic, slug: "shops" }} revealed />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await screen.findByText("рынок")).toBeVisible();
  expect(fetcher.mock.calls).toHaveLength(3);
  expect(fetcher).toHaveBeenLastCalledWith("/api/guest/shops/media?cardId=public-card&language=ru", expect.anything());
  expect(advance).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

test("dismissing the prompt keeps practice usable and does not prompt again on the next card", async () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  const fetcher = vi.fn();
  stubMedia(fetcher);
  const close = vi.fn();
  const props = { topic, card, revealed: false, busy: false, advance: vi.fn(), close };
  const { rerender } = render(<CollectionWord {...props} />);
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(close).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Show answer" })).toBeEnabled();

  rerender(<CollectionWord {...props} card={{ ...card, id: "new-card" }} revealed />);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Translate" }));
  expect(screen.getByRole("dialog")).toBeVisible();
});

test("matching source locale opens search and language changes keep interface and card", async () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["nl-NL", "en"]);
  const fetcher = vi.fn(async (url: string) => url.endsWith("=en")
    ? Response.json({ word: "market", definition: null, example: null })
    : new Response(null, { status: 404 }));
  stubMedia(fetcher);
  render(<CollectionWord topic={topic} card={card} revealed busy={false} advance={vi.fn()} close={vi.fn()} />);

  const search = screen.getByRole("searchbox", { name: "Search languages" });
  expect(search).toHaveFocus();
  expect(screen.getByRole("button", { name: /^Japanese/ })).toBeVisible();
  fireEvent.change(search, { target: { value: "Ghotuo" } });
  expect(screen.queryByRole("button", { name: /Ghotuo/ })).toBeNull();
  fireEvent.change(search, { target: { value: "Dutch" } });
  expect(screen.queryByRole("button", { name: /^Dutch(?: Nederlands)?$/i })).toBeNull();
  fireEvent.change(search, { target: { value: "English" } });
  fireEvent.click(screen.getByRole("button", { name: "English" }));
  expect(await screen.findByText("market")).toHaveAttribute("lang", "en");
  fireEvent.click(screen.getByTestId("guest-translation-language"));
  fireEvent.click(screen.getByRole("button", { name: /^Russian(?: русский)?$/i }));
  expect(await screen.findByText(getInterfaceCatalog("en").features.guestCollection.translationUnavailable)).toBeVisible();
  expect(fetcher).toHaveBeenLastCalledWith("/api/guest/market/media?cardId=public-card&language=ru", expect.anything());
  expect(screen.queryByText("market")).toBeNull();
  expect(screen.getByRole("button", { name: "Learn" })).toBeVisible();
  expect(readGuestTranslationLanguage()).toBe("ru");
});

test("plays only the published word before and after reveal and supports repeat playback", async () => {
  saveGuestTranslationLanguage("en");
  stubMedia(async () => new Response(null, { status: 404 }));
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
