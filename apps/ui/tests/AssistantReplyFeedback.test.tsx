import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AssistantReplyFeedback } from "@/components/training/wordlist/AssistantReplyFeedback";

const dictation = vi.hoisted(() => ({
  deliver: (_: string) => {},
  status: "idle" as "idle" | "recording",
}));
vi.mock("@/lib/audio/useAzureDictation", () => ({
  useAzureDictation: (receive: (text: string) => void) => {
    dictation.deliver = receive;
    return {
      supported: true, status: dictation.status,
      analyser: dictation.status === "recording" ? {} : undefined,
      toggle: vi.fn(), cancel: vi.fn(),
    };
  },
}));
vi.mock("@/lib/audio/DictationWaveform", () => ({
  DictationWaveform: () => <canvas aria-hidden="true" />,
}));
vi.mock("@/lib/platform/platformV2Http", () => ({
  authenticatedJsonHeaders: async () => ({}),
}));

afterEach(() => {
  dictation.status = "idle";
  vi.unstubAllGlobals();
});

it("attaches the current structured chat by default and submits editable dictation", async () => {
  const history = [{ question: "Test question", answer: "Test reply",
    suggestions: [{ kind: "partOfSpeech" as const, text: "expression" }] }];
  const request = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", request);
  const getHistory = vi.fn(() => history);
  render(<AssistantReplyFeedback replyRef="test-ref" locale="en"
    savedVote="down" getHistory={getHistory} onVoted={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Unhelpful answer" }));
  expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(true);
  expect(screen.queryByRole("button", { name: "Wrong meaning" })).toBeNull();
  expect(getHistory).not.toHaveBeenCalled();
  expect(screen.queryByText("Test reply")).toBeNull();
  act(() => dictation.deliver("A dictated comment"));
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("A dictated comment");
  expect(request).not.toHaveBeenCalled();
  fireEvent.submit(screen.getByRole("textbox").closest("form")!);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
    comment: "A dictated comment", includeHistory: true, history,
  });
});

it("sends the vote immediately and respects opting out before sending a comment", async () => {
  const request = vi.fn().mockResolvedValue({ ok: true });
  const getHistory = vi.fn(() => [{ question: "Test question", answer: "Test reply" }]);
  vi.stubGlobal("fetch", request);
  render(<AssistantReplyFeedback replyRef="test-ref" locale="en" getHistory={getHistory} onVoted={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Unhelpful answer" }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ replyRef: "test-ref", vote: "down" });
  const consent = screen.getByRole<HTMLInputElement>("checkbox");
  await waitFor(() => expect(consent.closest("fieldset")?.disabled).toBe(false));
  fireEvent.click(consent);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "A written comment" } });
  fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
    replyRef: "test-ref", vote: "down", comment: "A written comment",
  });
  expect(getHistory).not.toHaveBeenCalled();
});

it("shows the recording waveform and controls inside the comment field", () => {
  const props = { replyRef: "test-ref", locale: "en", savedVote: "down",
    getHistory: () => [], onVoted: () => {} } as const;
  const { rerender } = render(<AssistantReplyFeedback {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Unhelpful answer" }));
  const composer = screen.getByRole("textbox").parentElement!;
  expect(composer.contains(screen.getByRole("button", { name: "Dictate" }))).toBe(true);
  dictation.status = "recording";
  rerender(<AssistantReplyFeedback {...props} />);
  expect(composer.querySelector("canvas")).not.toBeNull();
  expect(composer.contains(screen.getByRole("button", { name: "Stop dictation" }))).toBe(true);
  expect(composer.contains(screen.getByRole("button", { name: "Cancel dictation" }))).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Send feedback" }).disabled).toBe(true);
});
