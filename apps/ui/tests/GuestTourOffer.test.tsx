import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { GuestTourOffer } from "@/components/onboarding/GuestTourOffer";
import { bundledInterfaceSnapshot, installInterfaceSnapshot } from "@/lib/i18n/runtime";

afterEach(() => {
  cleanup();
  installInterfaceSnapshot(bundledInterfaceSnapshot);
});

test.each(Object.keys(bundledInterfaceSnapshot.registry))("guest tour in %s offers two distinct actions", language => {
  const { tour, ui } = bundledInterfaceSnapshot.catalogs[language];
  const onStart = vi.fn();
  const onContinue = vi.fn();
  render(<GuestTourOffer language={language} onStart={onStart} onContinue={onContinue} />);
  const dialog = screen.getByRole("dialog", { name: tour.guestOfferTitle });
  expect(dialog).toHaveAccessibleDescription(tour.guestOfferBody);
  expect(dialog).toHaveAttribute("lang", language);
  expect(dialog).toHaveAttribute("dir", bundledInterfaceSnapshot.registry[language].direction);
  expect(dialog).toHaveAttribute("data-training-hotkeys-suspended", "true");
  expect(within(dialog).getAllByRole("button")).toHaveLength(2);
  fireEvent.click(within(dialog).getByRole("button", { name: tour.guestOfferStart }));
  expect(onStart).toHaveBeenCalledOnce();
  expect(onContinue).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: ui.trainingOverview.continue }));
  expect(onContinue).toHaveBeenCalledOnce();
  expect(onStart).toHaveBeenCalledOnce();
});

test.each([
  ["ar-EG", "ar", "ابدأ الجولة"],
  ["tr-TR", "tr", "Turu başlat"],
  ["nl_NL", "nl", "Rondleiding starten"],
  ["en-GB", "en", "Start tour"],
  ["zz-ZZ", "en", "Start tour"],
])("%s uses the matching primary locale or English", (language, locale, start) => {
  render(<GuestTourOffer language={language} onStart={vi.fn()} onContinue={vi.fn()} />);
  expect(screen.getByRole("dialog")).toHaveAttribute("lang", locale);
  expect(screen.getByRole("button", { name: start })).toBeVisible();
});

test("the offer reads the installed catalog and dismissing it continues training", () => {
  const snapshot = structuredClone(bundledInterfaceSnapshot);
  snapshot.catalogs.en.tour.guestOfferTitle = "Take a tour?";
  installInterfaceSnapshot(snapshot);
  const onStart = vi.fn();
  const onContinue = vi.fn();
  render(<GuestTourOffer language="en" onStart={onStart} onContinue={onContinue} />);
  const dialog = screen.getByRole("dialog", { name: "Take a tour?" });
  fireEvent(dialog, new Event("cancel", { cancelable: true }));
  expect(onContinue).toHaveBeenCalledOnce();
  expect(onStart).not.toHaveBeenCalled();
});
