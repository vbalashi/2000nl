import React from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AppFrame } from "@/components/navigation/AppFrame";
import { useWordGames } from "@/components/navigation/useWordGames";
import { GamesEnabled, WordGamesContext } from "@/components/navigation/WordGamesContext";
import { TrainingOverview } from "@/components/practice/TrainingOverview";
import { TrainingSessionChrome } from "@/components/training/v2/TrainingSessionChrome";

afterEach(() => {
  cleanup();
  history.replaceState(null, "", "/");
  vi.unstubAllEnvs();
});

function overview() {
  return <TrainingOverview interfaceLanguage="ru" state={{ status: "ready", trainings: [], mainId: null }}
    onLaunch={vi.fn()} onResume={vi.fn()} onCreate={vi.fn()} onEdit={vi.fn()} onRetry={vi.fn()} />;
}

test("the normal overview stays unchanged without the opt-in provider or in production", () => {
  vi.stubEnv("NODE_ENV", "development");
  const { rerender } = render(overview());
  expect(screen.queryByText("Игры со словами")).toBeNull();
  vi.stubEnv("NODE_ENV", "production");
  rerender(<WordGamesContext.Provider value={{ onOpen: vi.fn(), active: false }}>{overview()}</WordGamesContext.Provider>);
  expect(screen.queryByText("Игры со словами")).toBeNull();
});

function frame(active: boolean, onOpen: () => void, disabled = false) {
  return <WordGamesContext.Provider value={{ onOpen, active }}>
    <AppFrame activeDestination="training" interfaceLanguage="ru" themePreference="system"
      onNavigate={vi.fn()} onOpenSettings={vi.fn()} onCycleTheme={vi.fn()} navigationDisabled={disabled}>
      {overview()}
    </AppFrame>
  </WordGamesContext.Provider>;
}

test("both primary navigation bars show one Games tab and move the current marker", () => {
  vi.stubEnv("NODE_ENV", "development");
  const onOpen = vi.fn();
  const { rerender } = render(frame(false, onOpen));
  expect(screen.queryByText("Игры со словами")).toBeNull();
  for (const nav of screen.getAllByRole("navigation")) {
    const buttons = within(nav).getAllByRole("button");
    expect(buttons.map(b => b.textContent)).toEqual(["Тренировка", "Игры", "Библиотека", "Прогресс"]);
    fireEvent.click(buttons[1]);
  }
  expect(onOpen).toHaveBeenCalledTimes(2);
  rerender(frame(true, onOpen));
  for (const nav of screen.getAllByRole("navigation")) {
    expect(within(nav).getByRole("button", { current: "page" })).toHaveTextContent("Игры");
  }
  rerender(frame(true, onOpen, true));
  for (const button of screen.getAllByRole("button", { name: "Игры" })) expect(button).toBeDisabled();
  vi.stubEnv("NODE_ENV", "production");
  rerender(frame(false, onOpen));
  expect(screen.getAllByRole("button", { name: "Игры" })).toHaveLength(2);
});

test("a direct game link requires the flag and Dutch, blocks navigation during a write, and closes cleanly", () => {
  vi.stubEnv("NODE_ENV", "development");
  let enabled = false;
  history.replaceState(null, "", "/#games");
  const go = vi.fn();
  const {result, rerender} = renderHook((nl: boolean) => useWordGames("a", "training", go, nl), {initialProps: true, wrapper: ({children}) => <GamesEnabled.Provider value={enabled}>{children}</GamesEnabled.Provider>});
  expect(result.current.access).toBeNull();
  enabled = true;
  rerender(false);
  expect(result.current.active).toBe(false);
  rerender(true);
  expect(result.current.active).toBe(true);
  act(() => result.current.setPending(true));
  act(() => { result.current.go("library"); result.current.close(); });
  expect(result.current.active).toBe(true);
  expect(go).not.toHaveBeenCalled();
  act(() => result.current.setPending(false));
  act(() => result.current.close());
  expect(result.current.active).toBe(false);
  expect(location.hash).toBe("");
});

test("source, collection identity and underlying Library URL survive a contextual launch", () => {
  vi.stubEnv("NODE_ENV", "development");
  history.replaceState(null, "", "/?destination=library");
  const go = vi.fn();
  const {result} = renderHook(() => useWordGames("a", "library", go, true), {wrapper: ({children}) => <GamesEnabled.Provider value={true}>{children}</GamesEnabled.Provider>});
  const source = { kind:"collection", id:"c", name:"Garden" } as const;
  act(() => result.current.access?.onOpen(source));
  expect(location.search + location.hash).toBe("?destination=library#games");
  expect(result.current.source).toEqual(source);
  act(() => result.current.go("statistics"));
  expect(go).toHaveBeenCalledWith("statistics");
  expect(location.hash).toBe("");
  expect(result.current.active).toBe(false);
});

test("active training keeps its own controls even when games are available", () => {
  vi.stubEnv("NODE_ENV", "development");
  const onOpen = vi.fn();
  const onClose = vi.fn();
  const onHistory = vi.fn();
  const content = (disabled: boolean) => <WordGamesContext.Provider value={{ onOpen, active: false }}>
    <TrainingSessionChrome interfaceLanguage="en" scenario="understanding" mode="word-to-definition"
      disabled={disabled} cardFilter="both" presentation={{ kind: "ordinal", position: 2 }}
      approvedPresentation onHistory={onHistory} onClose={onClose} />
  </WordGamesContext.Provider>;
  const { rerender } = render(content(true));
  expect(screen.getAllByRole("button")).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Close session" })).toBeDisabled();
  rerender(content(false));
  expect(screen.queryByRole("button", { name: /game/i })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  fireEvent.click(screen.getByRole("button", { name: "Close session" }));
  expect(onHistory).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
  expect(onOpen).not.toHaveBeenCalled();
});
