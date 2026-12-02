import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { FirstRunWelcome, firstRunMaterialState } from "@/components/onboarding/FirstRunWelcome";

test.each([true, false])("continues only after the selected language catalog confirms eligible material = %s", eligible => {
  const catalog = [{ code: "nl", hasTrainingEligibleLists: true }, { code: "en", hasTrainingEligibleLists: eligible }];
  const next = vi.fn(), retry = vi.fn(), manage = vi.fn();
  const view = (status: "loading" | "ready" | "error") =>
    <FirstRunWelcome language="en" material={firstRunMaterialState({ status, catalog }, "en")}
      onContinue={next} onRetry={retry} onManageLanguages={manage} />;
  const host = render(view("loading"));
  const pending = screen.getByRole("button", { name: "Continue" });
  expect(pending).toBeDisabled();
  fireEvent.click(pending);
  host.rerender(view("error"));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledOnce();
  expect(next).not.toHaveBeenCalled();
  host.rerender(view("ready"));
  fireEvent.click(screen.getByRole("button", { name: eligible ? "Continue" : "Library" }));
  expect(next).toHaveBeenCalledWith(eligible ? "training" : "library");
});
