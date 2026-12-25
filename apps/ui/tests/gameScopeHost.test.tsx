import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import GameHost from "@/app/games/host";
import { freshProgress } from "@/app/games/progress";

vi.mock("@/lib/platform/platformV2Http", () => ({ authenticatedJsonHeaders: async () => ({}) }));
vi.mock("@/lib/training/listService", () => ({ fetchAvailableLists: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test.each([true, false])("a scoped round returns to Library after its first answer, write pending=%s", async pending => {
  const close = vi.fn();
  const writing = vi.fn();
  const content = {
    items: { one: { id: "one", key: "key", word: "bank", skill: "article",
      task: "Article", prompt: "___ bank", answers: ["de"], explain: "de bank" } },
    bindings: { one: { entryId: "bench" } },
    packs: { articles: [{ id: "a", title: "Articles", description: "", items: ["one"] }] },
  };
  let saved!: () => void;
  const submitted = new Promise<void>(resolve => { saved = resolve; });
  const api = vi.fn(async (url: string, init: RequestInit) => {
    if (url === "/games/content?lang=en") return Response.json(content);
    if (url === "/games/results") {
      if (init.method === "POST") await submitted;
      return Response.json(freshProgress());
    }
    if (url === "/games/words" && init.method === "POST")
      return Response.json({ total: 12318, articleCount: 12318, meaningCount: 20882, entryIds: ["bench"] });
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch", api);
  render(<GameHost userId="u" language="en" onClose={close} onPlayingChange={vi.fn()}
    onPendingChange={writing} onOpenLibrary={vi.fn()} returnTo="library"
    source={{kind:"scope",total:12318,selection:{all:true,groups:[],language:"nl",query:"",category:"browse",
      dictionaryIds:null,filters:{parts:[],article:null}}}} />);
  // The catalogue, progress and scoped word list resolve independently.
  await waitFor(() => {
    expect(screen.getByText("12,318 articles · 20,882 meanings")).toBeVisible();
    expect(screen.getByRole("button", {name: "Start · 1"})).toBeEnabled();
  });
  expect(api.mock.calls.filter(([url]) => url === "/games/words")).toHaveLength(1);
  const click = (name: string) => fireEvent.click(screen.getByRole("button", {name}));
  click("Start · 1");
  click("de");
  expect(writing).toHaveBeenLastCalledWith(true);
  if (!pending) {
    saved();
    await waitFor(() => expect(writing).toHaveBeenLastCalledWith(false));
    click("See results");
    click("Back to Library");
  } else {
    click("Leave round");
    expect(close).not.toHaveBeenCalled();
    saved();
  }
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(writing).toHaveBeenLastCalledWith(false);
});

test("Back on a failed answer waits for an explicit retry or discard", async () => {
  const close = vi.fn();
  const writing = vi.fn();
  const attempts: string[] = [];
  let online = false;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "/games/content?lang=en") return Response.json({
      items: { one: { id: "one", key: "key", word: "bank", skill: "article",
        task: "Article", prompt: "___ bank", answers: ["de"], explain: "de bank" } },
      bindings: { one: { entryId: "bench" } },
      packs: { articles: [{ id: "a", title: "Articles", description: "", items: ["one"] }] },
    });
    if (url !== "/games/results") throw Error("Unexpected request");
    if (init.method === "POST") {
      attempts.push(JSON.parse(String(init.body)).attemptId);
      if (!online) return new Response(null, {status: 503});
    }
    return Response.json(freshProgress());
  });
  render(<GameHost userId="u" language="en" onClose={close} onPlayingChange={vi.fn()}
    onPendingChange={writing} onOpenLibrary={vi.fn()} returnTo="progress"
    source={{kind:"topic",name:"Books",ids:["bench"]}} />);
  fireEvent.click(await screen.findByRole("button", {name: "de"}));
  const retry = await screen.findByRole("button", {name: "Try again"});
  const count = attempts.length;
  screen.getByRole("button", {name: "Leave without saving"}).focus();
  online = true;
  history.back();
  await waitFor(() => expect(retry).toHaveFocus());
  expect(attempts).toHaveLength(count);
  expect(close).not.toHaveBeenCalled();
  expect(writing).toHaveBeenLastCalledWith(true);
  fireEvent.click(retry);
  await waitFor(() => expect(writing).toHaveBeenLastCalledWith(false));
  expect(attempts).toHaveLength(count + 1);
  expect(new Set(attempts).size).toBe(1);
});

test("an exhausted Free player sees the game reset and can leave without writing another turn", async () => {
  const close = vi.fn();
  const api = vi.fn(async (url: string) => {
    if (url === "/games/content?lang=en") return Response.json({items:{},packs:{}});
    if (url === "/games/results") return Response.json({...freshProgress(),
      allowance:{limit:2, used:2, remaining:0, resetsAt:new Date(Date.now()+3600000).toISOString()}});
    if (url === "/games/words") return Response.json({entryIds:[],learningIds:[]});
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch",api);
  render(<GameHost userId="u" language="en" onClose={close} onPlayingChange={vi.fn()}
    onOpenLibrary={vi.fn()} source={{kind:"topic",name:"Fruit",ids:["a"]}} returnTo="progress"/>);
  await screen.findByText(/used today’s game questions/);
  fireEvent.click(screen.getByRole("button"));
  expect(close).toHaveBeenCalledOnce();
  expect(api.mock.calls.filter(([url])=>url==="/games/results")).toHaveLength(1);
});
