import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { TrainingGradeDeliveryNotice } from "@/components/training/TrainingGradeDeliveryNotice";

test("an unsaved rating stays with its account across navigation until dismissed", () => {
  const key = "2000nl.training.rejected-grade:learner";
  localStorage.setItem(key, "event-1");
  const notice = (userId: string) => <TrainingGradeDeliveryNotice key={userId} userId={userId} language="en" />;
  const view = render(notice("another"));
  expect(screen.queryByRole("alert")).toBeNull();
  view.rerender(notice("learner"));
  expect(screen.getByRole("alert")).toHaveTextContent("A previous rating could not be saved.");
  view.rerender(notice("another"));
  expect(screen.queryByRole("alert")).toBeNull();
  view.rerender(notice("learner"));
  fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(localStorage.getItem(key)).toBeNull();
});
