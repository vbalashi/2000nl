import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect } from "vitest";

export async function goBackFrom(depth: number) {
  await waitFor(() => expect(history.state?.__backLayer).toBe(depth));
  await act(async () => {
    const popped = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
    history.back();
    await popped;
  });
}

/** Exercise both sides of the actual session, with a draft above the session step. */
export async function checkExerciseBack(exit: () => void) {
  for (const action of ["Show answer", "Good"]) {
    await screen.findByRole("button", { name: action });
    fireEvent.click(screen.getByRole("button", { name: "Mark as known" }));
    await screen.findByRole("button", { name: "Return to learning" });
    await goBackFrom(2);
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.getByRole("button", { name: action })).toBeVisible();
    expect(exit).not.toHaveBeenCalled();
    if (action === "Show answer") fireEvent.click(screen.getByRole("button", { name: action }));
  }
  await goBackFrom(1);
  expect(exit).toHaveBeenCalledOnce();
}
