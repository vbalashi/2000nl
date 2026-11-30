import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AssistantReplyFeedback } from "@/components/training/wordlist/AssistantReplyFeedback";

const dictation = vi.hoisted(() => ({ deliver: (_: string) => {} }));
vi.mock("@/lib/audio/useAzureDictation", () => ({
  useAzureDictation: (receive: (text: string) => void) => {
    dictation.deliver = receive;
    return { supported: true, status: "idle", toggle: vi.fn(), cancel: vi.fn() };
  },
}));
vi.mock("@/lib/platform/platformV2Http", () => ({
  authenticatedJsonHeaders: async () => ({}),
}));

afterEach(() => { vi.unstubAllGlobals(); });

it("attaches structured chat without a preview and submits editable dictation", async () => {
  const history = [{ question: "Test question", answer: "Test reply",
    suggestions: [{ kind: "partOfSpeech" as const, text: "expression" }] }];
  const request = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", request);
  render(<AssistantReplyFeedback replyRef="test-ref" journey="draft" locale="en"
    savedVote="down" getHistory={() => history} onVoted={() => {}} />);
  fireEvent.click(screen.getAllByRole("button")[1]);
  fireEvent.click(screen.getByRole("checkbox"));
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
