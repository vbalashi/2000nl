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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("sends the original image bytes after Android picker access is lost", async () => {
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:test"; }
    static revokeObjectURL() {}
  });
  const screenshot = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "screenshot.png", { type: "image/png" });
  const read = FileReader.prototype.readAsArrayBuffer;
  let pickerAccess = true;
  vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementation(function (this: FileReader, file) {
    if (file === screenshot && !pickerAccess) throw new DOMException("Picker access lost", "NotReadableError");
    read.call(this, file);
  });
  const request = vi.fn(async (_url: string, init: RequestInit) =>
    Response.json({ id: (init.body as FormData).get("id") }));
  vi.stubGlobal("fetch", request);
  const { container } = render(<SupportFeedback language="en" userId="account" email="" visible />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Feedback" } });
  fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"]')!, { target: { files: [screenshot] } });

  const submit = screen.getByRole("button", { name: "Send feedback" });
  expect(submit).toBeDisabled();
  await screen.findByText("screenshot.png");
  pickerAccess = false;
  fireEvent.click(submit);
  await screen.findByText("Request received");

  const image = (request.mock.calls[0][1].body as FormData).get("file") as File;
  expect(image).not.toBe(screenshot);
  expect(image.name).toBe(screenshot.name);
  expect(image.type).toBe(screenshot.type);
  const uploaded = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(image);
  });
  expect(Array.from(new Uint8Array(uploaded))).toEqual([0x89, 0x50, 0x4e, 0x47]);
});

it("marks an unreadable pasted attachment and keeps the draft until it is removed", async () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementation(() => {
    throw new DOMException("Picker access lost", "NotReadableError");
  });
  render(<SupportFeedback language="en" userId="account" email="" visible />);
  const description = screen.getByRole("textbox");
  fireEvent.change(description, { target: { value: "Keep the draft" } });
  fireEvent.paste(description, { clipboardData: { files: [new File(["image"], "unavailable.png", { type: "image/png" })] } });

  expect(await screen.findByRole("alert")).toHaveTextContent("Check the highlighted attachment");
  expect(screen.getByText("unavailable.png").closest("li")).toHaveAttribute("data-failed", "true");
  const submit = screen.getByRole("button", { name: "Send feedback" });
  expect(submit).toBeDisabled();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Remove attachment.*unavailable\.png/ }));
  expect(submit).toBeEnabled();
  expect(description).toHaveValue("Keep the draft");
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

it.each(["text", "attachment", "diagnostics"] as const)(
  "checks the previous receipt and keeps an edited %s before an explicit separate submission", async change => {
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL() { return "blob:test"; }
      static revokeObjectURL() {}
    });
    let originalId: FormDataEntryValue | null = null;
    const request = vi.fn()
      .mockImplementationOnce(async (_url: string, init: RequestInit) => {
        originalId = (init.body as FormData).get("id");
        throw new TypeError("Response lost");
      })
      .mockImplementationOnce(async () => Response.json({ id: change === "attachment" ? null : originalId }))
      .mockImplementationOnce(async (_url: string, init: RequestInit) => Response.json({ id: (init.body as FormData).get("id") }));
    vi.stubGlobal("fetch", request);
    const { container } = render(<SupportFeedback language="en" userId="account" email="learner@example.test" visible />);
    const description = screen.getByRole("textbox");
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(description, { target: { value: "Original" } });
    if (change === "attachment") {
      fireEvent.change(fileInput, { target: { files: [new File(["1"], "photo.png", { type: "image/png" })] } });
      await screen.findByText("photo.png");
    }
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await screen.findByRole("alert");

    if (change === "text") fireEvent.change(description, { target: { value: "Edited" } });
    if (change === "attachment") {
      fireEvent.click(screen.getByRole("button", { name: /Remove attachment/ }));
      fireEvent.change(fileInput, { target: { files: [new File(["2"], "photo.png", { type: "image/png" })] } });
      await screen.findByText("photo.png");
    }
    if (change === "diagnostics") {
      fireEvent.click(screen.getByText("What will be sent"));
      fireEvent.click(screen.getByRole("checkbox", { name: "Include browser and device diagnostics" }));
    }
    fireEvent.click(screen.getByRole("button", { name: "Check earlier request" }));
    const sendNew = await screen.findByRole("button", { name: "Send as a separate request" });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0]).toBe(`/api/feedback/support?id=${originalId}`);
    expect(request.mock.calls[1][1].body).toBeUndefined();
    expect(screen.getByRole("status")).toHaveTextContent(change === "attachment" ? "may still arrive" : "received the earlier version");
    expect(description).toHaveValue(change === "text" ? "Edited" : "Original");

    fireEvent.click(sendNew);
    await screen.findByText("Request received");
    const next = request.mock.calls[2][1].body as FormData;
    expect(next.get("id")).not.toBe(originalId);
    expect(next.get("description")).toBe(change === "text" ? "Edited" : "Original");
    expect(next.has("diagnostics")).toBe(change !== "diagnostics");
    expect(next.has("file")).toBe(change === "attachment");
  },
);

it("retries the immutable body when the learner restores the original draft", async () => {
  const request = vi.fn().mockRejectedValueOnce(new TypeError("Response lost"))
    .mockImplementationOnce(async (_url: string, init: RequestInit) => Response.json({ id: (init.body as FormData).get("id") }));
  vi.stubGlobal("fetch", request);
  render(<SupportFeedback language="en" userId="account" email="learner@example.test" visible />);
  const description = screen.getByRole("textbox");
  fireEvent.change(description, { target: { value: "First" } });
  fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
  await screen.findByRole("alert");
  fireEvent.change(description, { target: { value: "Edited" } });
  expect(screen.getByRole("button", { name: "Check earlier request" })).toBeVisible();
  fireEvent.change(description, { target: { value: "First" } });
  fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
  await screen.findByText("Request received");
  expect(request.mock.calls[1][1].body).toBe(request.mock.calls[0][1].body);
});

it("keeps the edited draft when the receipt check fails and retries only the lookup", async () => {
  const request = vi.fn()
    .mockRejectedValueOnce(new TypeError("Response lost"))
    .mockResolvedValueOnce(Response.json({ error: "feedback_unavailable" }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ id: null }));
  vi.stubGlobal("fetch", request);
  render(<SupportFeedback language="en" userId="account" email="learner@example.test" visible />);
  const description = screen.getByRole("textbox");
  fireEvent.change(description, { target: { value: "First" } });
  fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
  await screen.findByRole("alert");
  fireEvent.change(description, { target: { value: "Changes to keep" } });
  fireEvent.click(screen.getByRole("button", { name: "Check earlier request" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load");
  fireEvent.click(screen.getByRole("button", { name: "Check earlier request" }));
  await screen.findByRole("button", { name: "Send as a separate request" });
  expect(description).toHaveValue("Changes to keep");
  expect(request.mock.calls.filter(([, init]) => init.method === "POST")).toHaveLength(1);
});

it("opens only the current account’s chat draft once and lets the learner edit and cancel", () => {
  const request = vi.fn();
  const onCancel = vi.fn();
  vi.stubGlobal("fetch", request);
  const props = { language: "en" as const, userId: "account", email: "", visible: true, onCancel };
  const draft = { userId: "account", text: "Statistics are empty." };
  const form = render(<SupportFeedback {...props} draft={{ ...draft, userId: "other" }} />);
  const field = screen.getByRole("textbox");
  expect(field).toHaveValue("");
  form.rerender(<SupportFeedback {...props} draft={draft} />);
  expect(field).toHaveValue(draft.text);
  fireEvent.change(field, { target: { value: "Only Tuesday is empty." } });
  form.rerender(<SupportFeedback {...props} draft={draft} />);
  expect(field).toHaveValue("Only Tuesday is empty.");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onCancel).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
});

it("keeps the existing feedback draft and appends the suggestion only on request", () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  const props = { language: "en" as const, userId: "account", email: "", visible: true };
  const form = render(<SupportFeedback {...props} />);
  const field = screen.getByRole("textbox");
  fireEvent.change(field, { target: { value: "My first question." } });
  form.rerender(<SupportFeedback {...props} draft={{ userId: "account", text: "My second question." }} />);
  expect(field).toHaveValue("My first question.");
  fireEvent.click(screen.getByRole("button", { name: "Add to draft" }));
  expect(field).toHaveValue("My first question.\n\nMy second question.");
  expect(request).not.toHaveBeenCalled();
});
