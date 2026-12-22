import React from "react";
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { PackBrowser } from "@/app/games/PackBrowser";
import { freshProgress } from "@/app/games/progress";
import type { Catalog, Item, Pack } from "@/app/games/model";

afterEach(cleanup);

function pack(id: string, title: string, count: number): Pack {
  return { id, title, description: title + " description", items: Array.from({length:count}, (_, i) => id + i) };
}

const plural = pack("a", "Long vowels", 20);
const short = pack("b", "Short vowels", 3);
const story = pack("c", "The station", 5);
const other = pack("d", "The park", 5);
const packs = { verbs:[pack("v","Verbs here",4)], articles:[pack("e","Article set",2)],
  plural:[plural, short], stories:[story, other] };
const items: Record<string, Item> = {};
for (const id of Object.values(packs).flatMap(rows => rows.flatMap(row => row.items))) {
  items[id] = { id, key:id, word:id, prompt:id + " ___", answers:["hidden"], task:"task", explain:"", skill:"plural" };
}
const content: Catalog = {packs, items};
const props = () => ({content, progress:freshProgress(), language:"en" as const, size:15, stories:false, group:"plural",
  onOpen:vi.fn(), onGroup:vi.fn(), onBack:vi.fn()});

test("sets show actual round size, route list and shortcut actions, and never list stories as an exercise", () => {
  const handlers = props();
  render(<PackBrowser {...handlers} group="missing" />);
  expect(screen.getByText("20 questions · 15 in this round")).toBeVisible();
  expect(screen.getByText(plural.description)).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Start set"}));
  expect(handlers.onOpen.mock.calls[0][0]).toBe(plural);
  fireEvent.click(screen.getByRole("button",{name:/Short vowels/}));
  expect(handlers.onOpen.mock.calls[1][0]).toBe(short);
  fireEvent.click(screen.getByRole("button",{name:"Articles"}));
  expect(handlers.onGroup).toHaveBeenLastCalledWith("articles");
  fireEvent.click(screen.getByRole("button",{name:"More types"}));
  const options = within(screen.getByRole("dialog"));
  expect(options.queryByText("Stories")).toBeNull();
  fireEvent.click(options.getByRole("button",{name:"Verbs"}));
  expect(handlers.onGroup).toHaveBeenLastCalledWith("verbs");
  fireEvent.click(screen.getByRole("button",{name:"Back to games"}));
  expect(handlers.onBack).toHaveBeenCalledOnce();
});

test("a started set takes priority and counts attempts including mistakes, without filling from another set", () => {
  const handlers = props();
  handlers.progress.seen = {b0:false,b1:true};
  render(<PackBrowser {...handlers} language="ru" />);
  expect(screen.getByRole("heading",{name:short.title})).toBeVisible();
  expect(screen.getByText("Осталось 1 задание · В раунде 1")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Продолжить"}));
  expect(handlers.onOpen.mock.calls[0][0]).toBe(short);
});

test("a fully played set replays the short tail instead of promising a full round", () => {
  const handlers = props();
  handlers.progress.seen = Object.fromEntries([...plural.items,...short.items].map(id=>[id,true]));
  handlers.progress.replayed = Object.fromEntries(plural.items.slice(0,15).map((id,i)=>[id,i+1]));
  render(<PackBrowser {...handlers} />);
  expect(screen.getByText("Complete · 5 in this round")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Play again"}));
  expect(handlers.onOpen.mock.calls[0][0]).toBe(plural);
});

test("stories show the current unanswered sample and continue the supplied unfinished story", () => {
  const handlers = props();
  handlers.progress.seen = {c0:false,d0:true};
  render(<PackBrowser {...handlers} stories group={other.id} />);
  expect(screen.getByText("d1 …")).toBeVisible();
  expect(screen.getByText("4 questions left · About 2 min")).toBeVisible();
  expect(screen.queryByText("hidden")).toBeNull();
  expect(screen.queryByText("More types")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Continue"}));
  expect(handlers.onOpen.mock.calls[0][0]).toBe(other);
  fireEvent.click(screen.getByRole("button",{name:/The station/}));
  expect(handlers.onOpen.mock.calls[1][0]).toBe(story);
});

test("empty catalog keeps the route back and does not invent a start", () => {
  render(<PackBrowser {...props()} content={{packs:{stories:[]},items:{}}} stories />);
  expect(screen.getByRole("status")).toHaveTextContent("No stories available.");
  expect(screen.getAllByRole("button")).toHaveLength(1);
});
