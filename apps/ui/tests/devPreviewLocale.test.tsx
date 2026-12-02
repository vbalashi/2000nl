import React from "react";
import { createHash, webcrypto } from "node:crypto";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import SenseCardGatePage from "@/app/dev/sense-card-gate/page";
import { bundledInterfaceSnapshot, getInterfaceSnapshot } from "@/lib/i18n/runtime";
import { canonicalJson, snapshotPayload } from "@/lib/i18n/snapshot-contract.mjs";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/dev/sense-card-gate",
  useSearchParams: () => new URLSearchParams(),
}));

const bootstrap = window as Window & { __2000NL_INTERFACE_CATALOG__?: unknown };
afterEach(() => {
  delete bootstrap.__2000NL_INTERFACE_CATALOG__;
  localStorage.clear();
  vi.unstubAllGlobals();
});

test("cold card fixtures wait for both pinned locales and switch language without accepting a stale response", async () => {
  localStorage.clear();
  localStorage.setItem("onboarding_language", "en");
  const snapshot = bundledInterfaceSnapshot;
  const hash = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");
  const revision = hash(snapshotPayload(snapshot));
  bootstrap.__2000NL_INTERFACE_CATALOG__ = {
    contract: snapshot.contract, registry: snapshot.registry, revision,
    hashes: Object.fromEntries(Object.entries(snapshot.catalogs).map(([code, value]) => [code, hash(value)])),
  };
  vi.stubGlobal("crypto", webcrypto);
  const pending = new Map<string, () => void>();
  const fetchLocale = vi.fn(async (url: string) => {
    const params = new URL(url, location.href).searchParams;
    expect(params.get("revision")).toBe(revision);
    const code = params.get("locale")!;
    await new Promise<void>(resolve => { pending.set(code, resolve); });
    return Response.json(snapshot.catalogs[code]);
  });
  vi.stubGlobal("fetch", fetchLocale);
  const view = render(await SenseCardGatePage({}));
  await waitFor(() => expect([...pending.keys()].sort()).toEqual(["nl", "ru"]));
  await act(async () => pending.get("nl")!());
  expect(screen.queryAllByRole("button", { name: /Melden|Report/ })).toHaveLength(0);
  await act(async () => pending.get("ru")!());
  expect((await screen.findAllByRole("button", { name: "Melden" })).length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "Antwoord tonen" })).toBeVisible();

  view.rerender(await SenseCardGatePage({ searchParams: Promise.resolve({ prototype: "reading" }) }));
  expect(await screen.findByRole("button", { name: "Antwoord tonen" })).toBeVisible();

  view.rerender(await SenseCardGatePage({ searchParams: Promise.resolve({ prototype: "exclusion-feedback" }) }));
  const language = await screen.findByRole("combobox", { name: "Язык прототипа" });
  expect(screen.getByRole("button", { name: "Отметить знакомым" })).toBeVisible();
  fireEvent.change(language, { target: { value: "uk" } });
  await waitFor(() => expect(pending.has("uk")).toBe(true));
  expect(screen.getByRole("button", { name: "Отметить знакомым" })).toBeVisible();
  fireEvent.change(language, { target: { value: "nl" } });
  expect(await screen.findByRole("button", { name: "Markeren als bekend" })).toBeVisible();
  await act(async () => pending.get("uk")!());
  await waitFor(() => expect(getInterfaceSnapshot().catalogs.uk).toBeDefined());
  expect(screen.getByRole("button", { name: "Markeren als bekend" })).toBeVisible();
  fireEvent.change(language, { target: { value: "uk" } });
  expect(await screen.findByRole("button", { name: "Позначити як знайоме" })).toBeVisible();
  expect(fetchLocale).toHaveBeenCalledTimes(3);
  expect(localStorage.getItem("onboarding_language")).toBe("en");
});
