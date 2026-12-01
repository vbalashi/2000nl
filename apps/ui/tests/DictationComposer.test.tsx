import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DictationComposer } from "@/components/practice/ui/DictationComposer";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";

it("offers separate stop and cancel actions and restores sending after transcription", () => {
  const speech = getInterfaceCatalog("en").features.dictation;
  const cancel = vi.fn();
  const toggle = vi.fn();
  const parentKeyDown = vi.fn();
  const renderComposer = (status: "idle" | "recording" | "transcribing") => (
    <form onKeyDown={parentKeyDown}>
      <DictationComposer
        input={{ "aria-label": "Comment", defaultValue: "Existing draft" }}
        dictation={{ status, cancel, toggle, dismissIssue: vi.fn(), supported: true, issue: null, analyser: undefined }}
        speech={speech}
        recordLabel="Dictate"
        leadingAction={<button type="button">Attach</button>}
        send={{ label: "Send" }}
      />
    </form>
  );
  const { rerender } = render(renderComposer("idle"));
  fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
  expect(toggle).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Attach" })).toBeEnabled();

  rerender(renderComposer("recording"));
  expect(screen.queryByRole("button", { name: "Attach" })).toBeNull();
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent(speech.recording);
  const stop = screen.getByRole("button", { name: speech.stop });
  fireEvent.keyDown(stop, { key: "Escape" });
  expect(toggle).toHaveBeenCalledTimes(2);
  expect(parentKeyDown).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: speech.cancel }));
  expect(cancel).toHaveBeenCalledTimes(1);

  rerender(renderComposer("transcribing"));
  expect(screen.getByRole("status")).toHaveTextContent(speech.transcribing);
  expect(screen.getByRole("button", { name: speech.stop })).toBeDisabled();

  rerender(renderComposer("idle"));
  expect(screen.getByRole("textbox")).toHaveValue("Existing draft");
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
});

it("shows a quiet recognition error outside the input and keeps dictation available", () => {
  const speech = getInterfaceCatalog("en").features.dictation;
  const toggle = vi.fn();
  const dismissIssue = vi.fn();
  render(<DictationComposer quiet issueDismissLabel="Dismiss" input={{ "aria-label": "Draft", defaultValue: "Kept draft" }}
    dictation={{ status: "idle", cancel: vi.fn(), toggle, dismissIssue, supported: true, issue: "noSpeech", analyser: undefined }}
    speech={speech} recordLabel="Dictate" />);
  const input = screen.getByRole("textbox");
  const issue = screen.getByRole("status");
  expect(issue).toHaveTextContent(speech.noSpeech);
  fireEvent.click(screen.getByRole("button", {name:"Dismiss"}));
  expect(dismissIssue).toHaveBeenCalledOnce();
  expect(input).toHaveValue("Kept draft");
  fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
  expect(toggle).toHaveBeenCalledOnce();
});
