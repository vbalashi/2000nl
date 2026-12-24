import React from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { GameSession } from "@/app/games/session";
import type { Round } from "@/app/games/model";
import en from "@/app/games/en.json";
import ru from "@/app/games/ru.json";
import { AssistantLauncherContext } from "@/components/navigation/AppUtilityNav";
import { GamesEnabled, WordGamesContext } from "@/components/navigation/WordGamesContext";
import { useWordGames } from "@/components/navigation/useWordGames";
import {
  defaultTrainingInteractions,
  TrainingInteractionPreferencesProvider,
  type TrainingInteractions,
} from "@/components/practice/ui/TrainingInteractionPreferences";

const round: Round = {
  title: "At the bakery",
  questions: [
    { id: "1", key: "a", skill: "plural", task: "", word: "brood", input: true,
      prompt: "Twee ___.", answers: ["broden"], explain: "Plural." },
    { id: "2", key: "b", skill: "article", task: "", word: "melk", options: ["de", "het"],
      prompt: "Hier is ___ melk.", answers: ["de"], explain: "Article." },
  ],
  alternate: false,
  retry: false,
};

const props = () => ({
  round, language: "en" as const, text: en, onAnswer: vi.fn(), onClose: vi.fn(), onRetry: vi.fn(),
});
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (value: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value } });
const header = () => within(screen.getByTestId("training-session-chrome"));

afterEach(() => {
  cleanup();
  history.replaceState(null, "", "/");
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("a round exposes only its title and a labelled ×, with the current bead and exact completed progress", () => {
  const session = props();
  render(
    <AssistantLauncherContext.Provider value={{ open: false, toggle: vi.fn() }}>
      <GameSession {...session} />
    </AssistantLauncherContext.Provider>,
  );
  expect(header().getByRole("heading", { level: 1 })).toHaveTextContent(round.title);
  expect(header().getAllByRole("button")).toHaveLength(1);
  expect(header().getByRole("button", { name: "Leave round" })).toHaveTextContent(/^$/);
  expect(header().queryByText(/\d+\s*\/\s*\d+/)).toBeNull();
  const track = screen.getByRole("progressbar", { name: "Session progress" });
  expect(track).toHaveAttribute("data-variant", "dots");
  expect(track).toHaveAttribute("aria-valuenow", "0");
  expect(track).toHaveAttribute("aria-valuemax", "2");
  expect(track.querySelectorAll("[data-progress-mark]")).toHaveLength(2);
  expect(track.querySelector("[data-progress-mark]")).toHaveStyle({ opacity: "0.48" });
  type("broden");
  click("Check");
  expect(track).toHaveAttribute("aria-valuenow", "0");
  click("Next");
  expect(track).toHaveAttribute("aria-valuenow", "1");
  click("de");
  click("See results");
  expect(track).toHaveAttribute("aria-valuenow", "2");
  click("Leave round");
  expect(session.onClose).toHaveBeenCalledOnce();
});

test.each([
  ["dots", true, true],
  ["wave", false, false],
  ["off", false, true],
] as const)("a resumed story follows the %s preference and completed count", (progressAnimation, alwaysShowCardCount, countVisible) => {
  const initial: TrainingInteractions = { ...defaultTrainingInteractions, progressAnimation, alwaysShowCardCount };
  render(
    <TrainingInteractionPreferencesProvider userId="test" initial={initial}>
      <GameSession {...props()} round={{ ...round, storyOffset: 3 }} />
    </TrainingInteractionPreferencesProvider>,
  );
  if (countVisible) expect(header().getByText("3 / 5")).toBeVisible();
  else expect(header().queryByText("3 / 5")).toBeNull();
  if (progressAnimation === "off") {
    expect(screen.queryByRole("progressbar")).toBeNull();
  } else {
    const track = screen.getByRole("progressbar");
    expect(track).toHaveAttribute("aria-valuenow", "3");
    expect(track).toHaveAttribute("aria-valuemax", "5");
    expect(track).toHaveAttribute("data-variant", progressAnimation);
  }
});

test("resuming a story labels the score as covering only this part of the story", () => {
  render(<GameSession {...props()} round={{ ...round, storyOffset: 3 }} />);
  type("broden");
  click("Check");
  click("Next");
  click("de");
  click("See results");
  expect(screen.getByText(en.storyPartDone)).toBeVisible();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "5");
  expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("2 / 2");
});

test("retry starts at zero and the Russian close action preserves an unchecked answer on Stay", () => {
  const session = props();
  render(<GameSession {...session} text={ru} language="ru" round={{ ...round, retry: true, storyOffset: 3 }} />);
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "2");
  type("bro");
  click("Выйти из раунда");
  expect(screen.getByRole("dialog")).toBeVisible();
  click("Остаться");
  expect(screen.getByRole("textbox")).toHaveValue("bro");
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
  expect(session.onClose).not.toHaveBeenCalled();
  click("Выйти");
  expect(session.onClose).toHaveBeenCalledOnce();
  expect(session.onAnswer).not.toHaveBeenCalled();
});

function routedSession() {
  vi.stubEnv("NODE_ENV", "development");
  const navigate = vi.fn();
  const { result } = renderHook(() => useWordGames("a", "training", navigate, true), {wrapper: ({children}) => <GamesEnabled.Provider value={true}>{children}</GamesEnabled.Provider>});
  act(() => result.current.access?.onOpen());
  act(() => result.current.setPlaying(true));
  const session = props();
  render(<WordGamesContext.Provider value={result.current.access}><GameSession {...session} /></WordGamesContext.Provider>);
  type("bro");
  return { result, navigate, session };
}

test("the desktop navigation waits for explicit discard and retains its requested destination", () => {
  const { result, navigate, session } = routedSession();
  act(() => result.current.go("library"));
  expect(navigate).not.toHaveBeenCalled();
  click("Stay");
  expect(screen.getByRole("textbox")).toHaveValue("bro");
  act(() => result.current.go("library"));
  click("Leave");
  expect(navigate).toHaveBeenCalledWith("library");
  expect(result.current.active).toBe(false);
  expect(session.onAnswer).not.toHaveBeenCalled();
});

test("Back can be cancelled or confirmed without adding another blocked history entry", async () => {
  const { result, session } = routedSession();
  history.back();
  fireEvent.click(await screen.findByRole("button", { name: "Stay" }));
  expect(location.hash).toBe("#games");
  expect(result.current.active).toBe(true);
  expect(screen.getByRole("textbox")).toHaveValue("bro");
  // Stay also removes the confirmation dialog from browser history.
  await waitFor(() => expect(history.state?.__backLayer).toBeUndefined());
  history.back();
  fireEvent.click(await screen.findByRole("button", { name: "Leave" }));
  await waitFor(() => expect(result.current.active).toBe(false));
  expect(location.hash).toBe("");
  expect(session.onAnswer).not.toHaveBeenCalled();
});

test("reload and navigation only warn while the typed answer remains unchecked", () => {
  const { result, session, navigate } = routedSession();
  const reload = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  expect(reload()).toBe(false);
  click("Check");
  expect(reload()).toBe(true);
  act(() => result.current.go("settings"));
  expect(navigate).toHaveBeenCalledWith("settings");
  expect(session.onAnswer).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("keyboard play focuses the next empty text field immediately after checking and advancing", () => {
  const session = props();
  const first = round.questions[0];
  render(<GameSession {...session} round={{...round, questions: [first, {...first, id: "another", key: "another"}]}} />);
  const field = screen.getByRole("textbox");
  expect(field).toHaveFocus();
  type("broden");
  fireEvent.keyDown(field, { key: "Enter" });
  expect(screen.getByRole("button", {name: "Next"})).toHaveFocus();
  click("Next");
  expect(screen.getByRole("textbox")).toHaveFocus();
  expect(screen.getByRole("textbox")).toHaveValue("");
  expect(session.onAnswer).toHaveBeenCalledOnce();
});

test("keyboard play follows mixed input and choices on a touch device", () => {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
  const first = round.questions[0];
  render(<GameSession {...props()} round={{ ...round, questions: [first, round.questions[1], { ...first, id: "third", key: "third" }] }} />);
  const field = screen.getByRole("textbox");
  expect(field).not.toHaveFocus();
  field.focus();
  type("broden");
  fireEvent.keyDown(field, { key: "Enter" });
  fireEvent.click(screen.getByRole("button", { name: "Next" }), { detail: 0 });
  expect(screen.getByRole("button", { name: "de" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("button", { name: "de" }), { key: "ArrowRight" });
  expect(screen.getByRole("button", { name: "het" })).toHaveFocus();
  click("het");
  fireEvent.click(screen.getByRole("button", { name: "Next" }), { detail: 0 });
  expect(screen.getByRole("textbox")).toHaveFocus();
});

test("touch-only play does not open the keyboard on the next input", () => {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
  const first = round.questions[0];
  render(<GameSession {...props()} round={{ ...round, questions: [first, { ...first, id: "second", key: "second" }] }} />);
  const field = screen.getByRole("textbox");
  field.focus();
  fireEvent.keyDown(field, { key: "b" });
  type("broden");
  click("Check");
  fireEvent.click(screen.getByRole("button", { name: "Next" }), { detail: 1 });
  expect(screen.getByRole("textbox")).not.toHaveFocus();
});

test("showing options transfers keyboard focus to the choices", () => {
  const first = { ...round.questions[0], options: ["broden", "broods"] };
  render(<GameSession {...props()} round={{ ...round, questions: [first] }} />);
  click("Show options");
  expect(screen.getByRole("button", { name: "broden" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("button", { name: "broden" }), { key: "ArrowDown" });
  expect(screen.getByRole("button", { name: "broods" })).toHaveFocus();
  click("broods");
  expect(screen.getByRole("button", { name: "See results" })).toHaveFocus();
});
