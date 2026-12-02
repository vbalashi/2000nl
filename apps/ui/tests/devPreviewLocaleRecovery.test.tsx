import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { PreviewLocaleBoundary } from "@/app/dev/PreviewLocaleBoundary";
import * as loader from "@/lib/i18n/clientSnapshot";
import { getInterfaceSnapshot, installInterfaceSnapshot } from "@/lib/i18n/runtime";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";

test("an offline preview opens its pinned locale when connectivity returns during the failed request", async () => {
  const snapshot = getInterfaceSnapshot();
  installInterfaceSnapshot({ ...snapshot, catalogs: { en: snapshot.catalogs.en } });
  vi.spyOn(loader, "initializeInterfaceSnapshot").mockResolvedValue();
  let finishOffline!: () => void;
  const ensure = vi.spyOn(loader, "ensureInterfaceLanguage")
    .mockImplementationOnce(() => new Promise(resolve => { finishOffline = resolve; }))
    .mockImplementationOnce(async () => { installInterfaceSnapshot(snapshot); });

  function Report() {
    return <button>{platformV2Message("nl", "senseCard.report")}</button>;
  }

  try {
    render(<PreviewLocaleBoundary language="nl"><Report /></PreviewLocaleBoundary>);
    await waitFor(() => expect(ensure).toHaveBeenCalledWith("nl"));
    expect(screen.getByRole("status")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();

    await act(async () => {
      window.dispatchEvent(new Event("online"));
      finishOffline();
    });
    expect(await screen.findByRole("button", { name: "Melden" })).toBeVisible();
    expect(ensure.mock.calls).toEqual([["nl"], ["nl"]]);
  } finally {
    vi.restoreAllMocks();
    installInterfaceSnapshot(snapshot);
  }
});
