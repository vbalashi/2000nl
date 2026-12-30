import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CollectionHome } from "@/components/guest/CollectionHome";
import { readStartupAppearance, STARTUP_COOKIE } from "@/lib/preferences/startupAppearance";

vi.mock("@/lib/i18n/useInterfaceLanguage", () => ({ useInterfaceLanguage: () => "en" }));

afterEach(() => {
  cleanup();
  const root = document.documentElement;
  delete root.dataset.startupMode;
  delete root.dataset.startupThemeMode;
  root.classList.remove("dark");
  document.cookie = STARTUP_COOKIE + "=; Max-Age=0; Path=/";
});

function props(started: number, used = started) {
  const topic = {
    slug: "dilum-nl-supermarkt", title: "In de supermarkt", language: "nl", count: 39, level: "A1",
    started, completed: used, startedToday: started, art: "/supermarkt.svg", gamesAvailable: true,
    card: used === 20 ? null : { id: "a", word: "appel", definition: "fruit", example: null },
    allowance: { limit: 20, used, remaining: 20 - used, resetsAt: "2030-05-22T04:00:00Z" },
  };
  return {
    topic, collections: [topic], busy: false, login: vi.fn(), upgrade: vi.fn(), start: vi.fn(),
    onSelect: vi.fn(), onWords: vi.fn(), games: vi.fn(),
  };
}

test.each([
  [0, "15 cards", "Start training"],
  [5, "10 cards left", "Continue training"],
  [15, "5 cards", "Start training"],
  [19, "1 card left", "Continue training"],
] as const)("the launch action and count follow the open run after %i actions", (started, count, label) => {
  const handlers = props(started);
  render(<CollectionHome {...handlers} />);
  expect(screen.getByText(count)).toBeVisible();
  expect(screen.queryByText(/~.*min/)).toBeNull();
  expect(screen.queryByText("Dilum 100")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: label }));
  expect(handlers.start).toHaveBeenCalledOnce();
});

test("the daily cutoff blocks launch while the publication and started words stay readable", () => {
  const handlers = props(7, 20);
  render(<CollectionHome {...handlers} />);
  expect(screen.getByText(/reached your daily Free limit/)).toBeVisible();
  expect(screen.getByText(/practise again on .*2030/)).toBeVisible();
  const start = screen.getByRole("button", { name: "Start training" });
  expect(start).toBeDisabled();
  fireEvent.click(start);
  expect(screen.queryByText(/\d+ cards|~.*min/)).toBeNull();
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.queryByText(/I know|Goal ·/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Started 7 of 39" }));
  fireEvent.click(screen.getByRole("button", { name: /My Words.*In de supermarkt.*Learning 7 of 39/ }));
  expect(handlers.onWords.mock.calls).toEqual([[false], [true]]);
  expect(handlers.login).not.toHaveBeenCalled();
  expect(handlers.start).not.toHaveBeenCalled();
});

test("each published source gets its own identity and the app's editorial icon", () => {
  const handlers = props(0);
  const starter = { ...handlers.topic, slug: "dilum-nl-starter", title: "Dilum 100", count: 100, art: "/starter.svg" };
  const view = render(<CollectionHome {...handlers} collections={[handlers.topic, starter]} />);
  const alternative = screen.getByRole("button", { name: starter.title });
  expect(alternative).toHaveAccessibleDescription(/A1/);
  expect(screen.queryByText("D1")).toBeNull();
  fireEvent.click(alternative);
  expect(handlers.onSelect).toHaveBeenCalledWith(starter.slug);
  expect(handlers.login).not.toHaveBeenCalled();
  expect(handlers.start).not.toHaveBeenCalled();

  view.rerender(<CollectionHome {...handlers} topic={starter} collections={[handlers.topic, starter]} />);
  const hero = screen.getByRole("region", { name: "Main training" });
  expect(new URL(hero.querySelector("img")!.src).pathname).toBe("/starter.svg");
  expect(within(hero).getByRole("button", { name: "Started 0 of 100" })).toBeVisible();
});

test("the shared frame wraps both tabs and an immersive run with one device appearance", () => {
  const handlers = props(0);
  const view = render(<CollectionHome {...handlers} />);
  const frame = document.querySelector("[data-app-frame]")!;
  expect(frame.closest('[data-colour-mode="app"]')).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Theme: System" }));
  fireEvent.click(screen.getByRole("button", { name: "Theme: Light" }));
  expect(document.documentElement).toHaveClass("dark");
  expect(readStartupAppearance(document.cookie)?.mode).toBe("dark");
  const nav = within(screen.getAllByRole("navigation")[0]);
  fireEvent.click(nav.getByRole("button", { name: "Library" }));
  expect(handlers.onWords).toHaveBeenCalledWith(false);
  view.rerender(<CollectionHome {...handlers}><p>Words</p></CollectionHome>);
  expect(nav.getByRole("button", { name: "Library" })).toHaveAttribute("aria-current", "page");
  fireEvent.click(nav.getByRole("button", { name: "Training" }));
  expect(handlers.onSelect).toHaveBeenCalledWith(handlers.topic.slug);
  view.rerender(<CollectionHome {...handlers} immersive><p>Card</p></CollectionHome>);
  expect(frame).toHaveAttribute("data-immersive", "true");
  expect(nav.getByRole("button", { name: "Training" })).toHaveAttribute("aria-current", "page");
  expect(screen.queryByText("Start training")).toBeNull();
  expect(screen.getByRole("button", { name: "Theme: Dark" })).toBeVisible();
  fireEvent.click(nav.getByRole("button", { name: "Games" }));
  expect(handlers.games).toHaveBeenCalledOnce();
  expect(handlers.login).not.toHaveBeenCalled();
});

test("a delayed start cannot be overtaken by another destination or a sign-in prompt", async () => {
  const handlers = props(0);
  const other = { ...handlers.topic, slug: "dilum-nl-huisarts", title: "De huisarts bellen" };
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  function Overview() {
    const [busy, setBusy] = React.useState(false);
    return <CollectionHome {...handlers} collections={[handlers.topic, other]} busy={busy}
      start={async () => {
        handlers.start();
        setBusy(true);
        await pending;
        setBusy(false);
      }} />;
  }
  render(<Overview />);
  const button = (name: string | RegExp) => screen.getByRole("button", { name });
  const nav = within(screen.getAllByRole("navigation")[0]);
  fireEvent.click(button("Start training"));
  expect(button("Settings")).toBeDisabled();
  expect(nav.getByRole("button", { name: "Library" })).toBeDisabled();
  expect(button(other.title)).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Started 0 of 39" })).toBeNull();
  for (const target of [button("Start training"), button("Settings"), button(/My Words/),
    button("Create training"), button(other.title), nav.getByRole("button", { name: "Games" }),
    nav.getByRole("button", { name: "Library" })]) fireEvent.click(target);
  expect(handlers.start).toHaveBeenCalledOnce();
  expect(handlers.login).not.toHaveBeenCalled();
  expect(handlers.onSelect).not.toHaveBeenCalled();
  expect(handlers.onWords).not.toHaveBeenCalled();
  expect(handlers.games).not.toHaveBeenCalled();

  await act(async () => { finish(); await pending; });
  fireEvent.click(button(/My Words/));
  expect(handlers.onWords).toHaveBeenCalledWith(true);
  fireEvent.click(button("Create training"));
  expect(handlers.login).toHaveBeenCalledOnce();
});

test("an in-flight card submission disables settings and desktop navigation", () => {
  const handlers = props(1);
  render(<CollectionHome {...handlers} immersive busy><p>Card</p></CollectionHome>);
  const settings = screen.getByRole("button", { name: "Settings" });
  expect(settings).toBeDisabled();
  fireEvent.click(settings);
  for (const button of within(screen.getAllByRole("navigation")[0]).getAllByRole("button")) {
    expect(button).toBeDisabled();
    fireEvent.click(button);
  }
  expect(handlers.onSelect).not.toHaveBeenCalled();
  expect(handlers.onWords).not.toHaveBeenCalled();
  expect(handlers.games).not.toHaveBeenCalled();
  expect(handlers.login).not.toHaveBeenCalled();
});

test("the guest picker switches to a published topic without mixing languages in the list", () => {
  const handlers = props(0);
  const english = {...handlers.topic, slug:"dilum-en-shop", title:"At the shop", language:"en"};
  render(<CollectionHome {...handlers} collections={[handlers.topic, english]}/>);
  expect(screen.queryByText(english.title)).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:/Learning language.*Dutch/}));
  fireEvent.click(screen.getByRole("menuitemradio", {name:"English"}));
  expect(handlers.onSelect).toHaveBeenCalledWith(english.slug);
  expect(handlers.start).not.toHaveBeenCalled();
});
