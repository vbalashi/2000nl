import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { PersonalDictionaryEntryDraft } from "@/components/training/wordlist/PersonalDictionaryEntryDraft";
import {
  openPersonalEditor,
  rememberPersonalSave,
} from "@/components/training/wordlist/personalSaveRecovery";
import {
  PersonalSaveRejected, PersonalImportAlreadySaved,
  readPersonalEditor,
  readPersonalSaveReceipt,
  type PersonalEditorSnapshot,
  type PersonalSaveRequest,
} from "@/lib/training/personalArticleClient";
import {
  rebasePersonalDraft,
  personalDraftConflicts,
} from "@/components/training/wordlist/personalEditorMerge";

vi.mock("@/components/training/wordlist/DraftWordAudio", () => ({ DraftWordAudio: () => null }));
vi.mock("@/lib/training/personalArticleClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/training/personalArticleClient")>()),
  readPersonalEditor: vi.fn(),
  readPersonalSaveReceipt: vi.fn(),
}));
afterEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
});
const props = {
  word: "huis",
  definition: "gebouw",
  languageCode: "nl",
  interfaceLanguage: "en" as const,
  mobile: false,
  assistantAvailable: false,
  userId: "owner",
  onClose: () => {},
  onRead: () => {},
  onChange: () => {},
  onSaved: vi.fn(),
};
const existing: PersonalEditorSnapshot = {
  word: "huis",
  article: "het",
  kind: "word",
  partOfSpeech: "zn",
  revision: "r1",
  senses: [{ entryId: "existing", definition: "gebouw", fields: [{ kind: "note", text: "remember" }] }],
};
const saveButton = () => screen.getByRole("button", { name: "Save meaning" });
function editDefinition(text: string) {
  fireEvent.click(screen.getByRole("button", { name: "Edit definition" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Edit definition" }), { target: { value: text } });
  fireEvent.blur(screen.getByRole("textbox", { name: "Edit definition" }));
}

test("a changed draft after a lost create response resolves the original save, then edits that entry", async () => {
  const save = vi
    .fn<(request: PersonalSaveRequest) => Promise<{ ids: string[]; revision: string }>>()
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce({ ids: ["created"], revision: "r1" })
    .mockResolvedValueOnce({ ids: ["created"], revision: "r2" });
  const view = render(<PersonalDictionaryEntryDraft {...props} saveArticle={save} />);
  fireEvent.click(saveButton());
  await screen.findByRole("alert");
  // The unacknowledged operation is still recoverable if the allowance just reached zero.
  view.rerender(
    <PersonalDictionaryEntryDraft
      {...props}
      saveArticle={save}
      onExplorePersonalMeanings={vi.fn()}
      allowances={{
        premium: false,
        manualUntil: null,
        aiRepliesRemaining: 0,
        dictationsRemaining: 0,
        personalMeaningsRemaining: 0,
      }}
    />,
  );
  editDefinition("woongebouw");
  fireEvent.click(saveButton());
  await waitFor(() =>
    expect(props.onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ id: "created", definition: "woongebouw" }),
    ),
  );
  const [first, replay, update] = save.mock.calls.map(([request]) => request);
  expect(replay).toEqual(first);
  expect(update.requestId).not.toBe(first.requestId);
  expect(update).toMatchObject({
    expectedRevision: "r1",
    anchorEntryId: "created",
    changeArticleHeader: false,
    senses: [{ entryId: "created", definition: "woongebouw" }],
  });
});

test("a completed request from an unmounted editor cannot clear the reopened draft or its pending receipt", async () => {
  let resolve!: (value: { ids: string[]; revision: string }) => void;
  const save = vi.fn(
    () =>
      new Promise<{ ids: string[]; revision: string }>((done) => {
        resolve = done;
      }),
  );
  const checkpoint = vi.fn();
  const original = render(
    <PersonalDictionaryEntryDraft {...props} saveArticle={save} onSaveState={checkpoint} />,
  );
  fireEvent.click(saveButton());
  const pending = checkpoint.mock.calls[0][0];
  original.unmount();
  render(
    <PersonalDictionaryEntryDraft
      {...props}
      initialSenses={pending.initialSenses}
      initialPending={pending.pending}
      saveArticle={save}
    />,
  );
  editDefinition("new local edits");
  await act(async () => resolve({ ids: ["created"], revision: "r1" }));
  expect(props.onSaved).not.toHaveBeenCalled();
  expect(checkpoint).toHaveBeenCalledTimes(1);
  expect(screen.getByText("new local edits")).toBeInTheDocument();
});

test("a conflict retains the draft and requires a choice for an overlapping definition", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(new PersonalSaveRejected("personal_article_changed"))
    .mockResolvedValueOnce({ ids: ["existing"], revision: "r3" });
  vi.mocked(readPersonalEditor).mockResolvedValue({
    ...existing,
    revision: "r2",
    senses: [
      {
        entryId: "existing",
        definition: "new server definition",
        fields: [{ kind: "note", text: "new note" }],
      },
    ],
  });
  render(
    <PersonalDictionaryEntryDraft
      {...props}
      initialSenses={existing.senses}
      baseline={existing}
      anchorEntryId="existing"
      initialArticle="het"
      initialPart="zn"
      saveArticle={save}
    />,
  );
  editDefinition("new draft definition");
  fireEvent.click(saveButton());
  const merge = await screen.findByRole("button", { name: "Merge into draft" });
  expect(merge).toBeDisabled();
  expect(screen.getByText("new draft definition", { selector: "span" })).toBeVisible();
  fireEvent.click(screen.getByRole("radio", { name: /Draft.*new draft definition/ }));
  fireEvent.click(merge);
  expect(screen.getByText("new note")).toBeInTheDocument();
  fireEvent.click(saveButton());
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][0]).toMatchObject({
    expectedRevision: "r2",
    changeArticleHeader: false,
    senses: [
      {
        entryId: "existing",
        definition: "new draft definition",
        fields: [{ kind: "note", text: "new note" }],
      },
    ],
  });
});

test("concurrent structured fields require an explicit saved/draft choice, including differences inside children", () => {
  const nested = (text: string) => ({
    kind: "expression" as const,
    text: "a",
    children: [{ kind: "explanation" as const, text }],
  });
  const base = { ...existing, senses: [{ ...existing.senses[0], fields: [nested("base")] }] };
  const latest = {
    ...existing,
    revision: "r2",
    senses: [{ ...existing.senses[0], fields: [nested("peer detail")] }],
  };
  const local = [
    {
      ...existing.senses[0],
      dirty: true,
      fields: [nested("base"), { kind: "note" as const, text: "my change" }],
    },
  ];
  expect(personalDraftConflicts(base, latest, base, local, (name) => name)).toEqual([
    expect.objectContaining({
      key: "existing.fields",
      saved: expect.stringContaining("peer detail"),
      draft: expect.stringContaining("my change"),
    }),
  ]);
  expect(
    rebasePersonalDraft(base, latest, base, local, { "existing.fields": "saved" }).senses[0].fields,
  ).toEqual(latest.senses[0].fields);
  expect(
    rebasePersonalDraft(base, latest, base, local, { "existing.fields": "draft" }).senses[0].fields,
  ).toEqual(local[0].fields);
});

test("existing article recovery stores just the account-scoped ID and reads the article again after a committed receipt", async () => {
  rememberPersonalSave("owner", "existing", "op-1");
  expect(Object.values(sessionStorage)).toEqual(["op-1"]);
  vi.mocked(readPersonalEditor)
    .mockResolvedValueOnce(existing)
    .mockResolvedValueOnce({ ...existing, revision: "r2" });
  vi.mocked(readPersonalSaveReceipt).mockResolvedValue({ ids: ["created"], revision: "r2" });
  const recovered = await openPersonalEditor("owner", "existing");
  expect(recovered).toMatchObject({ recovery: "confirmed", snapshot: { revision: "r2" } });
  expect(readPersonalSaveReceipt).toHaveBeenCalledWith("op-1");
  expect(sessionStorage.length).toBe(0);
});

test("a reload before the receipt exists keeps the original ID and the opened snapshot revision", async () => {
  rememberPersonalSave("owner", "existing", "op-2");
  vi.mocked(readPersonalEditor).mockResolvedValue(existing);
  vi.mocked(readPersonalSaveReceipt).mockResolvedValue(null);
  expect(await openPersonalEditor("owner", "existing")).toMatchObject({
    recovery: "unknown",
    snapshot: { revision: "r1" },
  });
  expect(Object.values(sessionStorage)).toEqual(["op-2"]);
});

test("an unchanged new draft retries the identical request once and returns its first receipt", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce({ ids: ["first"], revision: "r1" });
  render(<PersonalDictionaryEntryDraft {...props} saveArticle={save} />);
  fireEvent.click(saveButton());
  await screen.findByRole("alert");
  fireEvent.click(saveButton());
  await waitFor(() => expect(props.onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: "first" })));
  expect(save.mock.calls).toHaveLength(2);
  expect(save.mock.calls[0]).toEqual(save.mock.calls[1]);
});

test("an imported sense replays its exact target on retry and adds only the originally confirmed meaning", async () => {
  const target = {importId: "import", itemKey: "huis", name: "Les op de fiets", source: "subtitles" as const, platform: "youtube" as const};
  const collection = {id:"collection", name:"Les op de fiets (2)", labelIds:["video-id", "subtitles-id", "youtube-id"], labelNames:["video", "subtitles", "youtube"]};
  const save = vi.fn<(request: PersonalSaveRequest) => Promise<{ids:string[]; revision:string; importCollection?:typeof collection}>>()
    .mockRejectedValueOnce(new TypeError("response lost"))
    .mockResolvedValueOnce({ids:["saved-entry"], revision:"r1", importCollection:collection})
    .mockResolvedValueOnce({ids:["saved-entry"], revision:"r2"});
  const confirmed = vi.fn();
  render(<PersonalDictionaryEntryDraft {...props} importedSenseKey="original" importCollection={target}
    initialSenses={[{key:"original",definition:"gebouw"}]} saveArticle={save} onImportSaved={confirmed} />);
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(saveButton());
  await screen.findByRole("alert");
  editDefinition("woongebouw");
  fireEvent.click(saveButton());
  await waitFor(() => expect(props.onSaved).toHaveBeenCalled());
  const [first, retry, update] = save.mock.calls.map(([request]) => request);
  expect(first.importCollection).toEqual(target);
  expect(retry).toEqual(first);
  expect(update.importCollection).toBeUndefined();
  expect(update.senses[0].entryId).toBe("saved-entry");
  expect(confirmed).toHaveBeenCalledTimes(1);
  expect(confirmed).toHaveBeenCalledWith("saved-entry", collection);
  expect(props.onSaved).toHaveBeenCalledWith(expect.objectContaining({id:"saved-entry", importCollection:collection}));
});

test("an edited copy of a confirmed import keeps its local edits and opens only the committed meaning", async () => {
  const onRead = vi.fn();
  const save = vi.fn().mockRejectedValue(new PersonalImportAlreadySaved("original-entry"));
  render(<PersonalDictionaryEntryDraft {...props} word="edited headword" onRead={onRead}
    importedSenseKey="original" importCollection={{importId:"batch",itemKey:"huis",name:"Material",source:"web"}}
    initialSenses={[{key:"original",definition:"My edited definition"}]} saveArticle={save} />);
  fireEvent.click(saveButton());
  expect(await screen.findByRole("alert")).toHaveTextContent("already saved from this import");
  expect(save.mock.calls[0][0]).toMatchObject({headword:"edited headword", importCollection:{itemKey:"huis"}});
  expect(saveButton()).toBeDisabled();
  fireEvent.click(screen.getByRole("button", {name:"Read card"}));
  expect(onRead).toHaveBeenCalledWith("original-entry");
  expect(props.onSaved).not.toHaveBeenCalled();
});
