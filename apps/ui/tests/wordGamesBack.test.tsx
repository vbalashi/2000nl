import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { GamesPreview } from "@/app/games/preview";
import { freshProgress } from "@/app/games/progress";
import en from "@/app/games/en.json";
import { GamesEnabled, WordGamesContext } from "@/components/navigation/WordGamesContext";
import { useWordGames } from "@/components/navigation/useWordGames";

const item = { id: "q", key: "q", word: "boek", skill: "plural", task: "Plural",
  prompt: "Twee ___.", input: true, answers: ["boeken"], explain: "boeken" };
const pack = { id: "set", title: "Books", description: "", items: [item.id] };
const content = {
  items: { q: item }, bindings: { q: { entryId: "book" } },
  packs: { plural: [pack], stories: [{ ...pack, id: "story" }] },
};
const library = {
  words: [{ id: "b", article: "het", word: "boek", translation: "book", entryIds: ["book"], collectionEntries: {} }],
  collections: [],
};

function Host() {
  const games = useWordGames("a", "training", vi.fn(), true);
  return <WordGamesContext.Provider value={games.access}>
    {games.active ? <GamesPreview userId="a" language="en" text={en} library={library}
      content={content} allEntries={["book"]} progress={freshProgress()} onAnswer={vi.fn()}
      onClose={games.close} onPlayingChange={games.setPlaying} /> :
      <button onClick={() => games.access?.onOpen()}>Open games</button>}
  </WordGamesContext.Provider>;
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
async function back() {
  // A browser gesture happens after the current event's microtasks.
  await Promise.resolve();
  history.back();
}
function openGames() {
  render(<GamesEnabled.Provider value={true}><Host /></GamesEnabled.Provider>);
  click("Open games");
}
afterEach(() => {
  cleanup();
  history.replaceState(null, "", "/");
});

test("Back cancels the draft prompt, then returns to the pack list before the catalog", async () => {
  openGames();
  click(/Game sets/);
  click("Start set");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "boe" } });
  await back();
  expect(await screen.findByRole("dialog")).toBeVisible();
  await back();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("textbox")).toHaveValue("boe");
  await back();
  fireEvent.click(await screen.findByRole("button", { name: "Leave" }));
  expect(await screen.findByRole("button", { name: "Start set" })).toBeVisible();
  await waitFor(() => expect(history.state?.__backLayer).toBeUndefined());
  await back();
  expect(await screen.findByRole("button", { name: /Game sets/ })).toBeVisible();
  await back();
  expect(await screen.findByRole("button", { name: "Open games" })).toBeVisible();
});

test("Back walks the material panel one step at a time and retains the selection", async () => {
  openGames();
  click(/Change/);
  click("Individual words");
  click(/het boek/);
  click("Choose exercises");
  await back();
  expect(await screen.findByRole("button", { name: /het boek/ })).toHaveAttribute("aria-pressed", "true");
  await back();
  expect(await screen.findByRole("button", { name: "Individual words" })).toBeVisible();
  await back();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("button", { name: /Game sets/ })).toBeVisible();
  await back();
  expect(await screen.findByRole("button", { name: "Open games" })).toBeVisible();
});

test("Back from an ordinary round returns to Games without leaving it", async () => {
  openGames();
  click("Start");
  expect(screen.getByRole("textbox")).toBeVisible();
  await back();
  expect(await screen.findByRole("button", { name: /Game sets/ })).toBeVisible();
  await back();
  expect(await screen.findByRole("button", { name: "Open games" })).toBeVisible();
});
