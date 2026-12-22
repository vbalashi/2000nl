import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { POST } from "@/app/games/topic/route";

const {account, catalog, bindings} = vi.hoisted(() => ({account:vi.fn(), catalog:vi.fn(), bindings:vi.fn()}));
vi.mock("@/app/games/server", () => ({gameAccount:account, gameCatalog:catalog, gameBindings:bindings}));
vi.mock("@/lib/platform/serverSupabase", () => ({
  jsonNoStore: (body: unknown, status = 200) =>
    Response.json(body, {status, headers: {"cache-control": "no-store"}}),
}));

const primary = "00000000-0000-4000-8000-000000000001";
const partner = "00000000-0000-4000-8000-000000000002";
const submit = (body: unknown) =>
  POST(new NextRequest("http://localhost/games/topic", {method:"POST", body:JSON.stringify(body)}));

it("reports distinct skills and meaning coverage without exposing questions", async () => {
  account.mockResolvedValue({});
  catalog.mockResolvedValue({
    packs:{articles:[{items:["one","variant"]}], synonyms:[{items:["pair"]}], stories:[{items:["story"]}]},
    items:{
      one:{key:"article"}, variant:{key:"article"},
      pair:{key:"pair", skill:"synonym"}, story:{key:"story"},
    },
  });
  bindings.mockResolvedValue({
    one:{entryId:primary}, variant:{entryId:primary},
    pair:{entryId:primary, partnerEntryId:partner}, story:{entryId:primary},
  });

  const one = await submit({ids:[primary, primary]});
  expect(one.headers.get("cache-control")).toBe("no-store");
  expect(await one.json()).toEqual({questions:1, meanings:1, groups:[{id:"articles", count:1}]});

  const both = await submit({ids:[primary, partner]});
  expect(await both.json()).toEqual({questions:2, meanings:2,
    groups:[{id:"articles", count:1}, {id:"synonyms", count:1}]});
});

it("checks account and payload before loading the catalog", async () => {
  catalog.mockClear();
  account.mockResolvedValueOnce(Response.json({}, {status:401})).mockResolvedValueOnce({});
  expect((await submit({ids:[primary]})).status).toBe(401);
  expect((await submit({ids:["not-a-meaning-id"]})).status).toBe(400);
  expect(catalog).not.toHaveBeenCalled();
});
