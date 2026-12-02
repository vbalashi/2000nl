import React from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { createHash, webcrypto } from "node:crypto";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ArticleTranslation } from "@/components/practice/article/ArticleContent";
import { initializeInterfaceSnapshot, ensureInterfaceLanguage } from "@/lib/i18n/clientSnapshot";
import { bundledInterfaceSnapshot, getInterfaceSnapshot, installInterfaceSnapshot } from "@/lib/i18n/runtime";
import { canonicalJson, snapshotPayload } from "@/lib/i18n/snapshot-contract.mjs";

const hash = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  installInterfaceSnapshot(bundledInterfaceSnapshot);
});

it("loads literal labels for visible content and follows the current language when requests finish out of order", async () => {
  vi.stubGlobal("crypto", webcrypto);
  localStorage.setItem("onboarding_language", "en");
  const published = structuredClone(bundledInterfaceSnapshot);
  published.catalogs.ru.ui.article.literally = "Буквальный перевод";
  published.catalogs.nl.ui.article.literally = "Letterlijke vertaling";
  const revision = hash(snapshotPayload(published));
  const index = { contract: published.contract, revision, registry: published.registry,
    hashes: Object.fromEntries(Object.entries(published.catalogs).map(([code, value]) => [code, hash(value)])) };
  const requests: URL[] = [];
  const finish = new Map<string, () => void>();
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input, location.href);
    if (url.searchParams.has("index")) return Response.json(index);
    requests.push(url);
    const locale = url.searchParams.get("locale")!;
    return new Promise<Response>(resolve => finish.set(locale, () => resolve(Response.json(published.catalogs[locale]))));
  });
  await initializeInterfaceSnapshot();
  expect(Object.keys(getInterfaceSnapshot().catalogs)).toEqual(["en"]);

  const article = (code: string, visible: boolean) => <>
    {["one", "two"].map(key => <ArticleTranslation key={key} interfaceLanguage="en" language={code}
      text="A natural translation" literalText="A literal translation" visible={visible} />)}
  </>;
  const view = render(article("ru-RU", false));
  const labels = () => Array.from(view.container.querySelectorAll("[data-literal-translation]"), node => node.textContent);
  expect(requests).toHaveLength(0);
  view.rerender(article("ru-RU", true));
  await waitFor(() => expect(finish.has("ru")).toBe(true));
  expect(labels()).toEqual(Array(2).fill("(A literal translation)"));
  view.rerender(article("nl", true));
  await waitFor(() => expect(finish.has("nl")).toBe(true));
  const deliver = (code: string) => act(async () => {
    finish.get(code)!();
    await ensureInterfaceLanguage(code);
  });
  await deliver("nl");
  const dutch = Array(2).fill("(Letterlijke vertaling: A literal translation)");
  expect(labels()).toEqual(dutch);
  await deliver("ru");
  expect(labels()).toEqual(dutch);
  view.rerender(article("ru", true));
  expect(labels()).toEqual(Array(2).fill("(Буквальный перевод: A literal translation)"));
  expect(requests.map(url => [url.searchParams.get("locale"), url.searchParams.get("revision")])).toEqual([
    ["ru", revision], ["nl", revision],
  ]);
});

it("hydrates the same literal text with a full server catalog and an English-only browser", async () => {
  const article = (visible: boolean) => <ArticleTranslation interfaceLanguage="en" language="ru"
    text="Приносит пользу" literalText="Приносит выгоду" visible={visible} />;
  const container = document.createElement("div");
  container.innerHTML = renderToString(article(false));
  const serverLiteral = container.querySelector("[data-literal-translation]");
  expect(serverLiteral).toHaveTextContent("Приносит выгоду");
  installInterfaceSnapshot({ ...bundledInterfaceSnapshot, catalogs: { en: bundledInterfaceSnapshot.catalogs.en } });
  const onRecoverableError = vi.fn();
  const root = hydrateRoot(container, article(false), { onRecoverableError });
  try {
    await act(async () => {});
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector("[data-literal-translation]")).toBe(serverLiteral);
    expect(serverLiteral?.textContent).toBe("(Приносит выгоду)");
    await act(async () => {
      installInterfaceSnapshot(bundledInterfaceSnapshot);
      root.render(article(true));
    });
    expect(serverLiteral).toHaveTextContent("(буквально: Приносит выгоду)");
  } finally {
    await act(async () => root.unmount());
  }
});
