import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { publicCatalogUrl } from "@/lib/collections/publicDestination";
import { CollectionPreviewProvider } from "@/lib/collectionPreview";
import { PublicCatalog } from "@/components/guest/CollectionAlternatives";
import { markGuestTranslationPrompted } from "@/lib/guest/translationPreference";
import { CollectionEntry } from "@/components/guest/CollectionEntry";
import { useCollectionContinuation } from "@/components/guest/CollectionContinuation";

vi.mock("@/components/auth/AuthScreen", () => ({
  AuthScreen: ({ collectionSlug, header }: { collectionSlug: string; header?: React.ReactNode }) => <>{header}<div>login {collectionSlug}</div></>,
}));
vi.mock("@/lib/i18n/useInterfaceLanguage", () => ({ useInterfaceLanguage: () => "en" }));
const auth = vi.hoisted(() => ({ owner: "account" }));
vi.mock("@/lib/auth/browserSession", () => ({
  readBrowserSessionBeforeDeadline: async () => ({ data: { session: { user: { id: auth.owner }, access_token: "test" } } }),
}));

const topic = { title: "Market", language: "nl", count: 8, level: "A1", examples: ["een", "twee"] };
const preview = (completed: number) => Response.json({ ...topic, slug:"market", started:completed, startedToday:completed, completed,
  card: completed === 8 ? null : { id: "item-" + completed, word: "kaart", definition: "uitleg" } });
beforeEach(() => markGuestTranslationPrompted());
afterEach(() => { sessionStorage.clear(); auth.owner = "account"; window.history.replaceState({}, "", "/"); cleanup(); vi.unstubAllGlobals(); });

function stubCollectionFetch(fetcher: (url: string, init: RequestInit) => unknown) {
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url.endsWith("&kind=details")) return Promise.resolve(Response.json({}));
    return fetcher(url, init);
  });
}

test("the next reveal rechecks admission and drops the cached card on closure", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(preview(0)).mockResolvedValueOnce(preview(0))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  stubCollectionFetch(fetcher);
  render(<CollectionEntry slug="market" />);
  fireEvent.click(await screen.findByText("Start training"));
  fireEvent.click(await screen.findByText("Show answer"));
  await screen.findByText("login market");
  expect(screen.queryByText("uitleg")).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test("stale answers reload the current step without replaying the rating", async () => {
  const conflict = Response.json({ error: "stale" }, { status: 409 });
  const fetcher = vi.fn().mockImplementation(async () => preview(4));
  fetcher.mockResolvedValueOnce(preview(4)).mockResolvedValueOnce(preview(4)).mockResolvedValueOnce(preview(4))
    .mockResolvedValueOnce(conflict).mockResolvedValueOnce(preview(5));
  stubCollectionFetch(fetcher);
  render(<CollectionEntry slug="market" />);
  fireEvent.click(await screen.findByText("Continue training"));
  fireEvent.click(await screen.findByText("Show answer"));
  fireEvent.click(await screen.findByText("Learn"));
  await screen.findByText("Show answer");
  const writes = fetcher.mock.calls.filter(([, init]) => init.method === "POST");
  expect(writes).toHaveLength(1);
  expect(JSON.parse(writes[0][1].body)).toEqual({ step: 5, cardId: "item-4", rating: 0 });
  expect(conflict.bodyUsed).toBe(true);
});

function Training() {
  return <p>{useCollectionContinuation(true, false)?.listId}</p>;
}

test("returning from a requested save imports later progress once", async () => {
  sessionStorage.setItem("collection:save", JSON.stringify({slug:"market", until: Date.now()+60000}));
  try {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ ...topic, collectionId:"selected-list", completed:7 }))
      .mockResolvedValueOnce(Response.json({saved:7, skipped:0}));
    stubCollectionFetch(fetcher);
    render(<CollectionEntry slug="market" userId="account"><Training /></CollectionEntry>);
    await screen.findByText("selected-list");
    expect(fetcher.mock.calls.map(([, init]) => init.method ?? "GET")).toEqual(["GET", "POST"]);
    expect(sessionStorage.getItem("collection:save")).toBeNull();
  } finally {
    sessionStorage.removeItem("collection:save");
  }
});

test("an explicit claim continues the selected training", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ ...topic, collectionId: "selected-list", completed: 5 }))
    .mockResolvedValueOnce(Response.json({ saved: 4, skipped: 1 }));
  stubCollectionFetch(fetcher);
  window.history.replaceState({}, "", "/collections/market");
  render(<CollectionEntry slug="market" userId="account"><Training /></CollectionEntry>);
  const save = await screen.findByRole("button", {name:"Save"});
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toBe("/api/collections/market");
  expect(fetcher.mock.calls[0][1].headers.get("Authorization")).toBe("Bearer test");
  fireEvent.click(save);
  await waitFor(() => expect(screen.getByText("selected-list")).toBeTruthy());
  expect(window.location.pathname).toBe("/collections/market");
});

test("returning to a visible tab rechecks closure even without a click", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(preview(0)).mockResolvedValueOnce(new Response(null, { status: 401 }));
  stubCollectionFetch(fetcher);
  render(<CollectionEntry slug="market" />);
  await screen.findByText("Start training");
  fireEvent.focus(window);
  await screen.findByText("login market");
  expect(screen.queryByText("Market")).toBeNull();
});

test("a changed account cannot claim the previous prompt", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ ...topic, collectionId: "selected-list", completed: 2 }));
  stubCollectionFetch(fetcher);
  render(<CollectionEntry slug="market" userId="account" />);
  const save = await screen.findByRole("button", {name:"Save"});
  auth.owner = "other";
  fireEvent.click(save);
  await screen.findByRole("alert");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("a guest can continue past five words and events contain only the public topic and milestone", async () => {
  let completed = 0;
  stubCollectionFetch(vi.fn(async (_: string, init: RequestInit) => preview(init.method === "POST" ? ++completed : completed)));
  const events: unknown[] = [];
  const listener = (event: Event) => events.push((event as CustomEvent).detail);
  window.addEventListener("2000nl:collection", listener);
  try {
    render(<CollectionEntry slug="market" />);
    fireEvent.click(await screen.findByText("Start training"));
    for (let i = 0; i < 5; i++) {
      fireEvent.click(await screen.findByText("Show answer"));
      fireEvent.click(await screen.findByText("Learn"));
    }
    await screen.findByText("Save your progress?");
    expect(screen.queryByText("Show answer")).toBeNull();
    fireEvent.click(screen.getByText("Continue without signing in"));
    fireEvent.click(await screen.findByText("Show answer"));
    fireEvent.click(await screen.findByText("Learn"));
    await waitFor(()=>expect(completed).toBe(6));
    expect(screen.queryByText("Save your progress?")).toBeNull();
    expect(events).toEqual(["opened", "first_step", "fifth_step"].map(name => ({ name, slug: "market" })));
  } finally {
    window.removeEventListener("2000nl:collection", listener);
  }
});

test("old catalog links still open a guest publication without forcing sign-in", async () => {
  window.history.replaceState({}, "", "/collections/market?signin=1");
  const fetcher = vi.fn().mockResolvedValueOnce(preview(0));
  stubCollectionFetch(fetcher);
  render(<CollectionEntry slug="market" />);
  await screen.findByText("Start training");
  expect(fetcher.mock.calls[0][0]).toBe("/api/guest/market?catalog=1");
  expect(screen.queryByText("login market")).toBeNull();
});

test("closed guest access retains the selected collection for sign-in", async () => {
  window.history.replaceState({}, "", "/collections/market?signin=1");
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, {status:401}));
  stubCollectionFetch(fetcher);
  render(<CollectionPreviewProvider value={{ ...topic, title:"Op de markt", listId:"list", slug:"market", version:"v1" }}>
    <CollectionEntry slug="market" />
  </CollectionPreviewProvider>);
  await screen.findByText("login market");
  expect(screen.getByText("Op de markt")).toHaveAttribute("lang", "nl");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("the sign-in hint cannot override access checks for an existing account", async () => {
  window.history.replaceState({}, "", "/collections/market?signin=1");
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, {status:404}));
  stubCollectionFetch(fetcher);
  render(<CollectionEntry slug="market" userId="account" />);
  await screen.findByRole("alert");
  expect(fetcher.mock.calls[0][0]).toBe("/api/collections/market");
  expect(screen.queryByText("login market")).toBeNull();
});

test("retired topics point to the configured public catalog", async () => {
  stubCollectionFetch(vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 })));
  const catalog = "http://localhost:4390/ru/2000nl/#featured-collections";
  render(<PublicCatalog url={publicCatalogUrl(catalog)}><CollectionEntry slug="retired" /></PublicCatalog>);
  expect(await screen.findByRole("link", { name: "Collections" })).toHaveAttribute("href", catalog);
});

test("unavailable topics link to the account library without a public catalog", async () => {
  stubCollectionFetch(vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 })));
  render(<CollectionEntry slug="retired" userId="account" />);
  expect(await screen.findByRole("link", { name: "Library" })).toHaveAttribute("href", "/?destination=library");
});

test.each(["javascript:void(0)", "//example.test", "https://user@example.test", "http://example.test"])(
  "rejects unsafe catalog setting %s", value => expect(publicCatalogUrl(value)).toBeUndefined(),
);

test("a full set ends at fifteen and the next set uses the five remaining exercises", async () => {
  let used = 14;
  const fetcher = vi.fn(async (_:string, init:RequestInit) => {
    if (init.method === "POST") used++;
    return Response.json({...topic, slug:"market", count:39, started:used, startedToday:used, completed:used,
      allowance:{limit:20,used,remaining:20-used,resetsAt:new Date(Date.now() + 3600000).toISOString()},
      card:{id:"word-"+used,word:"woord",definition:"uitleg"}});
  });
  stubCollectionFetch(fetcher);
  render(<CollectionEntry slug="market" />);
  fireEvent.click(await screen.findByText("Continue training"));
  fireEvent.click(await screen.findByText("Show answer"));
  fireEvent.click(await screen.findByText("Learn"));
  const next = await screen.findByRole("button",{name:"Another 5 cards"});
  expect(screen.queryByText("Show answer")).toBeNull();
  fireEvent.click(next);
  await screen.findByText("Show answer");
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax","5");
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","0");
  expect(used).toBe(15);
});

test("the overview never equates today's budget with a collection's lifetime started count", async () => {
  let today = 20;
  const fetcher = vi.fn(async () => Response.json({
    ...topic,slug:"market",count:39,started:7,startedToday:today ? 7 : 0,completed:20,
    card:today ? null : {id:"new",word:"word",definition:"definition"},
    allowance:{limit:20,used:today,remaining:20-today,resetsAt:new Date(Date.now() + 3600000).toISOString()},
  }));
  vi.stubGlobal("fetch",fetcher);
  render(<CollectionEntry slug="market" />);
  expect(await screen.findByText("Start training")).toBeDisabled();
  expect(screen.getByText("Started 7 of 39")).toBeVisible();
  today = 0;
  fireEvent.focus(window);
  expect(await screen.findByText("15 cards")).toBeVisible();
  expect(screen.getByText("Started 7 of 39")).toBeVisible();
  expect(screen.getByText("Start training")).toBeEnabled();
});

test("reading during the daily cutoff is free and closure removes the library on refresh", async () => {
  const data = {...topic,slug:"market",started:4,startedToday:4,completed:20,card:null,
    allowance:{limit:20,used:20,remaining:0,resetsAt:new Date(Date.now() + 3600000).toISOString()}};
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(data))
    .mockResolvedValueOnce(Response.json({collections:[data],words:[{word:"markt",definition:"marketplace",started:true}]}))
    .mockResolvedValueOnce(new Response(null,{status:401}));
  vi.stubGlobal("fetch",fetcher);
  render(<CollectionEntry slug="market" />);
  fireEvent.click(await screen.findByText("Started 4 of 8"));
  expect(await screen.findByText("marketplace")).toBeVisible();
  fireEvent.focus(window);
  await screen.findByText("login market");
  expect(screen.queryByText("marketplace")).toBeNull();
  expect(fetcher.mock.calls[1][0]).toBe("/api/guest/market/library");
  expect(fetcher.mock.calls.every(([,init])=>!init.method)).toBe(true);
});

test("refocusing a revealed card preserves its answer until another step is accepted", async () => {
  let completed = 1;
  const fetcher = vi.fn(async () => preview(completed));
  stubCollectionFetch(fetcher);
  render(<CollectionEntry slug="market" />);
  fireEvent.click(await screen.findByText("Continue training"));
  fireEvent.click(await screen.findByText("Show answer"));
  await screen.findByText("Learn");
  fireEvent.focus(window);
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4));
  await waitFor(() => expect(screen.getByRole("button", {name:"Learn"})).toBeEnabled());
  completed++;
  fireEvent.focus(window);
  expect(await screen.findByText("Show answer")).toBeVisible();
  expect(screen.queryByText("Learn")).toBeNull();
});

test("restoring a daily budget while viewing results returns to the overview without starting", async () => {
  let used = 19;
  const fetcher = vi.fn(async (_: string, init: RequestInit) => {
    if (init.method === "POST") used++;
    const completed = used || 20;
    return Response.json({ ...topic, slug:"market", count:39, started:completed, startedToday:used, completed,
      allowance:{limit:20,used,remaining:20-used,resetsAt:new Date(Date.now()+3600000).toISOString()},
      card:used === 20 ? null : {id:"item-" + completed,word:"kaart",definition:"uitleg"} });
  });
  stubCollectionFetch(fetcher);
  render(<CollectionEntry slug="market" />);
  fireEvent.click(await screen.findByText("Continue training"));
  fireEvent.click(await screen.findByText("Show answer"));
  fireEvent.click(await screen.findByText("Learn"));
  await screen.findByRole("button",{name:"Back to training overview"});
  expect(screen.getByRole("button",{name:/Market.*Started 20 of 39/})).toBeEnabled();
  used = 0;
  fireEvent.focus(window);
  expect(await screen.findByText("Start training")).toBeEnabled();
  expect(screen.getByText("15 cards")).toBeVisible();
  expect(screen.queryByText("Show answer")).toBeNull();
  expect(fetcher.mock.calls.filter(([,init])=>init.method==="POST")).toHaveLength(1);
});

test.each([401, 403, 404, 503])("home keeps ordinary login when the starter is unavailable (%i)", async status => {
  const denied = Response.json({ error: "login_required" }, {status});
  stubCollectionFetch(async () => denied);
  render(<CollectionEntry slug="dilum-nl-starter" homeFallback={<div>Ordinary login</div>} />);
  expect(await screen.findByText("Ordinary login")).toBeVisible();
  expect(denied.bodyUsed).toBe(true);
});
