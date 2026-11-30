import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SupportFeedback } from "@/components/feedback/SupportFeedback";

vi.mock("@/lib/platform/platformV2Http", () => ({
  authenticatedJsonHeaders: async () => new Headers({ authorization: "Bearer test", "content-type": "application/json" }),
}));
vi.mock("@/lib/audio/useAzureDictation", () => ({
  useAzureDictation: (onText: (text: string) => void) => ({
    toggle: () => onText("Dictated text."),
    cancel: () => undefined,
    status: "idle",
    supported: true,
  }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("lets a learner edit dictation, turn off diagnostics, and retry with the same receipt ID", async () => {
  const fetch = vi.fn().mockImplementationOnce(async () => Response.json({ error: "unavailable" }, { status: 503 }));
  fetch.mockImplementationOnce(async (_url: string, init: RequestInit) =>
    Response.json({ id: (init.body as FormData).get("id") }));
  vi.stubGlobal("fetch", fetch);
  render(<SupportFeedback language="en" userId="account" email="learner@example.test" visible />);
  fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
  const description = screen.getByRole("textbox");
  expect(description).toHaveValue("Dictated text.");
  fireEvent.change(description, { target: { value: "Edited text." } });
  fireEvent.click(screen.getByText("What will be sent"));
  fireEvent.click(screen.getByRole("checkbox", { name: "Include browser and device diagnostics" }));
  const submit = screen.getByRole("button", { name: "Send feedback" });
  fireEvent.click(submit);

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not send feedback");
  expect(description).toHaveValue("Edited text.");
  fireEvent.click(submit);

  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Request received"));
  const [first, second] = fetch.mock.calls.map(([, init]) => init.body as FormData);
  expect(first.get("description")).toBe("Edited text.");
  expect(first.has("diagnostics")).toBe(false);
  expect(second.get("id")).toBe(first.get("id"));
  expect(description).toHaveValue("");
});

it("shows a dated receipt in My requests and preserves an unfinished draft across tabs", async () => {
  const id = "e3b131ed-7ab1-4ad7-b614-82d257a83654";
  const request = vi.fn().mockResolvedValue(Response.json({
    items: [{ id, created_at: "2026-11-30T12:00:00Z" }], hasNext: false,
  }));
  vi.stubGlobal("fetch", request);
  render(<SupportFeedback language="en" userId="account" email="learner@example.test" visible />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Unfinished draft" } });
  const history = screen.getByRole("tab", { name: "My requests" });
  fireEvent.click(history);
  expect(history).toHaveAttribute("aria-selected", "true");
  expect(await screen.findByText(id)).toBeVisible();
  expect(screen.getByText("Nov 30, 2026")).toBeVisible();
  expect(request).toHaveBeenCalledWith("/api/feedback/support?page=1", expect.objectContaining({ headers: expect.anything() }));
  fireEvent.keyDown(history, { key: "ArrowLeft" });
  expect(screen.getByRole("textbox")).toHaveValue("Unfinished draft");
});
