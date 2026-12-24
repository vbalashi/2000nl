import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PersonalCardAssistant, type AssistantSession } from "@/components/training/wordlist/PersonalCardAssistant";
import { usePersonalCardDrafts } from "@/components/training/wordlist/usePersonalCardDrafts";
import { PersonalDictionaryEntryDraft } from "@/components/training/wordlist/PersonalDictionaryEntryDraft";

vi.mock("@/components/training/wordlist/DraftWordAudio", () => ({ DraftWordAudio: () => null }));

async function back(depth: number) {
  await waitFor(() => expect(history.state?.__backLayer).toBe(depth));
  history.back();
}

const word = { word: "huis", definition: "gebouw", languageCode: "nl", interfaceLanguage: "en" } as const;

it("closes prompts, imported conversation and mobile editor in order without deleting or submitting the draft", async () => {
  const close = vi.fn();
  const remove = vi.fn();
  const save = vi.fn();
  function Editor() {
    const [open, setOpen] = React.useState(true);
    return open && <PersonalDictionaryEntryDraft {...word} mobile assistantAvailable
      initialConversation={{turns: [], draft: "unfinished message"}}
      onClose={() => { close(); setOpen(false); }} onDeleteDraft={remove} saveArticle={save}
      onChange={vi.fn()} onRead={vi.fn()} onSaved={vi.fn()} />;
  }
  render(<Editor />);
  fireEvent.click(screen.getByRole("button", {name: "Prompts"}));
  expect(screen.getByRole("menu")).toBeInTheDocument();
  await back(3);
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(screen.getByRole("textbox", {name: "Message to the assistant"})).toHaveValue("unfinished message");
  await back(2);
  await waitFor(() => expect(screen.queryByRole("button", {name: "Close assistant"})).toBeNull());
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByText("gebouw")).toBeInTheDocument();
  await back(1);
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(remove).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it("keeps the active assistant open when dismissing reply feedback and ignores hidden chats", async () => {
  const close = vi.fn();
  const hiddenClose = vi.fn();
  const chat = { context: null, destinationLabel: "Library", translationLanguage: null,
    onSelect: vi.fn(), onOpenCollection: vi.fn() };
  const session: AssistantSession = new Map([["global", {
    draft: "",
    turns: [{question: "Explain huis", feedbackVote: "down", reply: {
      mode: "provider", message: "A house", suggestions: [], feedback: {ref: "test", journey: "search"},
    }}],
  }]]);
  function Chat() {
    const [active, setActive] = React.useState(true);
    return <>
      <PersonalCardAssistant {...word} senseKey="global" session={session} ordinal={1} onApply={vi.fn()}
        globalChat={{...chat, active}} onClose={() => { close(); setActive(false); }} />
      <div hidden>
        <PersonalCardAssistant {...word} senseKey="hidden" ordinal={1} onApply={vi.fn()}
          globalChat={{...chat, active: false}} onClose={hiddenClose} />
      </div>
    </>;
  }
  render(<Chat />);
  fireEvent.click(screen.getByRole("button", {name: "Unhelpful answer"}));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.change(screen.getByRole("textbox", {name: "Add a comment (optional)"}),
    {target: {value: "Keep my comment private"}});
  await back(2);
  await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
  fireEvent.click(screen.getByRole("button", {name: "Unhelpful answer"}));
  expect(screen.getByDisplayValue("Keep my comment private")).toBeInTheDocument();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  await back(2);
  await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
  expect(close).not.toHaveBeenCalled();
  await back(1);
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(hiddenClose).not.toHaveBeenCalled();
});

it("keeps a pending save mounted and allows Back again after a failed response", async () => {
  const close = vi.fn();
  let reject!: (error: Error) => void;
  const save = vi.fn(() => new Promise<never>((_, fail) => { reject = fail; }));
  const view = render(<PersonalDictionaryEntryDraft {...word} mobile assistantAvailable={false}
    onClose={close} saveArticle={save} onChange={vi.fn()} onRead={vi.fn()} onSaved={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", {name: "Save meaning"}));
  expect(save).toHaveBeenCalledTimes(1);
  const popped = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), {once: true}));
  await back(1);
  await popped;
  expect(close).not.toHaveBeenCalled();
  await act(async () => reject(new TypeError("offline")));
  await screen.findByRole("alert");
  await back(1);
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledTimes(1);
  view.unmount();
});


it("restores the unsent question only for its own card after closing both layers", async () => {
  function Library() {
    const shelf = usePersonalCardDrafts("questions-owner", "nl");
    const [open, setOpen] = React.useState(false);
    const draft = shelf.active;
    if (open && draft) return <PersonalDictionaryEntryDraft mobile assistantAvailable
      word={draft.word} definition={draft.definition} languageCode="nl" interfaceLanguage="en"
      importedSenseKey={draft.sessionKey} questionDrafts={shelf.questionDrafts}
      onClose={() => setOpen(false)} onChange={vi.fn()} onRead={vi.fn()} onSaved={vi.fn()} />;
    return <>{["huis", "auto"].map(name => <button key={name} onClick={() => {
      shelf.open({word: name, sessionKey: name, definition: "test", partOfSpeech: null});
      setOpen(true);
    }}>{name}</button>)}</>;
  }
  render(<Library />);
  const open = (name: string) => {
    fireEvent.click(screen.getByRole("button", {name}));
    fireEvent.click(screen.getByRole("button", {name: "Ask AI"}));
    return screen.getByRole("textbox", {name: "Message to the assistant"});
  };
  const dismiss = async () => {
    await back(2);
    await waitFor(() => expect(screen.queryByRole("button", {name: "Close assistant"})).toBeNull());
    await back(1);
    await screen.findByRole("button", {name: "huis"});
  };
  fireEvent.change(open("huis"), {target: {value: "My private question"}});
  await dismiss();
  expect(open("auto")).toHaveValue("");
  await dismiss();
  expect(open("huis")).toHaveValue("My private question");
  await dismiss();
  const stored = sessionStorage.getItem('2000nl.personal-card-drafts.v1.["questions-owner","nl"]');
  expect(stored).toContain("huis");
  expect(stored).not.toContain("My private question");
});
