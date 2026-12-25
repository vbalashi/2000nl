// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { DailyExerciseLimit } from "@/components/training/DailyExerciseLimit";

const { useCheckoutAvailable } = vi.hoisted(() => ({ useCheckoutAvailable: vi.fn() }));
vi.mock("@/lib/billing/useCheckoutAvailable", () => ({ useCheckoutAvailable }));

test("shows the reset date and only offers an upgrade when checkout is available", () => {
  const onUpgrade = vi.fn();
  const onExit = vi.fn();
  const panel = () => <DailyExerciseLimit userId="learner" language="en" completed={20} resetsAt="2027-06-14T02:00:00Z" onUpgrade={onUpgrade} onExit={onExit} />;
  useCheckoutAvailable.mockReturnValue(false);
  const { rerender } = render(panel());
  expect(screen.getByRole("heading", { name: "That’s all for today" })).toBeVisible();
  expect(screen.getByText(/reached your daily Free limit/)).toBeVisible();
  expect(screen.queryByText(/With Premium/)).toBeNull();
  expect(screen.getByText(/You can practise again on .*2027/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Upgrade to Premium" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back to training overview" }));
  expect(onExit).toHaveBeenCalledOnce();

  useCheckoutAvailable.mockReturnValue(true);
  rerender(panel());
  expect(screen.getByText(/With Premium/)).toBeVisible();
  expect(screen.getByRole("button", {name:"Back to training overview"})).toBeVisible();
  const upgrade = screen.getByRole("button", { name: "Upgrade to Premium" });
  fireEvent.click(upgrade);
  expect(onUpgrade).toHaveBeenCalledWith(upgrade);
});
