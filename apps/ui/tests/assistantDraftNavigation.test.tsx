import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { GlobalAssistantContext } from "@/components/training/wordlist/GlobalAssistantContext";
import { PersonalCardAssistant } from "@/components/training/wordlist/PersonalCardAssistant";

vi.mock("@/lib/audio/useAzureDictation", () => ({
  useAzureDictation: () => ({ status: "idle", supported: false, cancel: () => {} }),
}));

const context: GlobalAssistantContext = {
  entryId: "first-entry", word: "stoel", definition: "zitmeubel", languageCode: "nl",
  translation: null, ordinal: 1, query: "", scope: "", searchCategory: "headwords",
  libraryScope: { dictionaryIds: null }, presentationIdentity: "first-card", cardSide: "front", exercise: { prompt: "stoel" },
};
const movedCard = { ...context, presentationIdentity: "second-card" };
const draft = { word: "bank", definition: "zitmeubel", fields: [], partOfSpeech: "zn", article: "de", kind: "word" };

it.each([
  { name: "same card", destination: "Library", active: true, card: context, auto: true },
  { name: "revealed side of the same card", destination: "Library", active: true, card: { ...context, cardSide: "back" as const, exercise: { prompt: "stoel", answer: "chair" } }, auto: true },
  { name: "another screen", destination: "Settings", active: true, card: context, auto: false },
  { name: "another card with the same entry", destination: "Library", active: true, card: movedCard, auto: false },
  { name: "closed panel", destination: "Library", active: false, card: context, auto: false },
  { name: "reopened panel", destination: "Library", active: true, card: context, reopen: true, auto: false },
  { name: "return to the original screen", destination: "Library", active: true, card: context, returnToOrigin: true, auto: false },
])("opens a late draft appropriately on the $name", async ({ destination, active, card, auto, reopen, returnToOrigin }) => {
  let respond!: (response: Response) => void;
  const request = vi.fn(() => new Promise<Response>(resolve => { respond = resolve; }));
  const openDraft = vi.fn();
  const chat = (destinationLabel: string, active: boolean, context: GlobalAssistantContext) =>
    <PersonalCardAssistant
      userId="owner" word={context.word} definition={context.definition} languageCode="nl"
      interfaceLanguage="en" senseKey="nl" ordinal={1} requestReply={request}
      onClose={vi.fn()} onApply={vi.fn()}
      globalChat={{ active, context, destinationLabel, translationLanguage: "en", onSelect: vi.fn(),
        onOpenCollection: vi.fn(), onEditorDraft: openDraft }}
    />;

  const view = render(chat("Library", true, context));
  const composer = screen.getByRole("textbox", { name: "Message to the assistant" });
  fireEvent.change(composer, { target: { value: "Create a card for bank" } });
  fireEvent.keyDown(composer, { key: "Enter" });
  await waitFor(() => expect(request).toHaveBeenCalledOnce());

  if (reopen) view.rerender(chat("Library", false, context));
  if (returnToOrigin) view.rerender(chat("Settings", true, context));
  view.rerender(chat(destination, active, card));
  await act(async () => respond(Response.json({
    mode: "provider", message: "Draft ready.", suggestions: [], editorDraft: draft,
  })));

  expect(openDraft).toHaveBeenCalledTimes(auto ? 1 : 0);
  if (!auto) {
    if (!active) view.rerender(chat(destination, true, card));
    fireEvent.click(await screen.findByRole("button", { name: "Go to draft · bank" }));
    expect(openDraft).toHaveBeenCalledExactlyOnceWith(draft, "nl", expect.any(String));
  }
});
