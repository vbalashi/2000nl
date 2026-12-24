import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DialogSurface } from "@/components/practice/ui/DialogSurface";
import { MorphologyPractice } from "@/components/practice/morphology/MorphologyPractice";
import type { MorphologyPracticePrompt } from "@/lib/training/morphologyPractice";

const prompts: MorphologyPracticePrompt[] = [
  {
    id: "sense-1-plural",
    lemma: "knoop",
    meaning: "Iets om een jas dicht te maken",
    slot: "plural",
    answers: ["knopen"],
  },
  {
    id: "sense-1-diminutive",
    lemma: "knoop",
    meaning: "Iets om een jas dicht te maken",
    context: "Bij een kledingstuk",
    slot: "diminutive",
    answers: ["knoopje"],
  },
];

describe("MorphologyPractice", () => {
  it("Back closes inline practice before its article and restores focus", async () => {
    const user = userEvent.setup();
    const dismiss = vi.fn();
    function Article() {
      const [open, setOpen] = React.useState(false);
      return <DialogSurface onDismiss={dismiss} aria-label="Article">
        <MorphologyPractice prompts={prompts} interfaceLanguage="en" languageCode="nl" inline={{open, setOpen}} />
      </DialogSurface>;
    }
    render(<Article />);
    const toggle = screen.getByRole("button", {name: "Practice forms"});
    await user.click(toggle);
    await user.type(screen.getByRole("textbox"), "kn");
    history.back();
    await waitFor(() => expect(toggle).toHaveFocus());
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(dismiss).not.toHaveBeenCalled();
    history.back();
    await waitFor(() => expect(dismiss).toHaveBeenCalledOnce());
  });

  it("checks attempts, reveals an answer on request, and advances entirely in the card", async () => {
    const user = userEvent.setup();
    const onCardShortcut = vi.fn();
    render(<div onKeyDown={onCardShortcut}><MorphologyPractice prompts={prompts} interfaceLanguage="en" languageCode="nl" /></div>);

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Practice forms"}));
    const input = screen.getByRole("textbox", {name: "Your answer"});
    expect(input).toHaveFocus();
    expect(input).toHaveAccessibleDescription("Plural knoop Iets om een jas dicht te maken");
    expect(screen.queryByText("knopen")).not.toBeInTheDocument();

    await user.type(input, "knop{Enter}");
    expect(screen.getByRole("status")).toHaveTextContent("Try again");
    expect(screen.queryByText("knopen")).not.toBeInTheDocument();
    await user.clear(input);
    await user.type(input, "knopen{Enter}");
    expect(screen.getByRole("status")).toHaveTextContent("Correct");
    await user.click(screen.getByRole("button", {name: "Next form"}));

    expect(input).toHaveFocus();
    expect(input).toHaveValue("");
    expect(input).toHaveAccessibleDescription("Diminutive knoop Iets om een jas dicht te maken Bij een kledingstuk");
    await user.click(screen.getByRole("button", {name: "Show answer"}));
    expect(screen.getByRole("status")).toHaveTextContent("knoopje");
    await user.click(screen.getByRole("button", {name: "Finish"}));
    expect(screen.getByText("Practice complete")).toHaveFocus();
    expect(onCardShortcut).not.toHaveBeenCalled();
  });

  it("discards a draft when the entry changes and restores focus on Escape", async () => {
    const user = userEvent.setup();
    const {rerender} = render(<MorphologyPractice prompts={prompts} interfaceLanguage="en" languageCode="nl" />);

    await user.click(screen.getByRole("button", {name: "Practice forms"}));
    await user.type(screen.getByRole("textbox"), "draft");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", {name: "Practice forms"})).toHaveFocus();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", {name: "Practice forms"}));
    await user.type(screen.getByRole("textbox"), "old entry");
    rerender(<MorphologyPractice prompts={[{...prompts[0], id: "sense-2-plural", meaning: "Nieuw"}]} interfaceLanguage="en" languageCode="nl" />);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Practice forms"}));
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.getByText("Nieuw")).toBeVisible();

    rerender(<MorphologyPractice prompts={[]} interfaceLanguage="en" languageCode="nl" />);
    expect(screen.queryByRole("button", {name: "Practice forms"})).not.toBeInTheDocument();
  });
});
