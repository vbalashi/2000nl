import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PersonalCardAssistant, type AssistantSnapshot } from "@/components/training/wordlist/PersonalCardAssistant";

import { CollectionAddition } from "@/components/training/wordlist/CollectionAddition";
import { CollectionFromSelection } from "@/components/training/wordlist/CollectionFromSelection";
import { PersonalDictionaryEntryDraft } from "@/components/training/wordlist/PersonalDictionaryEntryDraft";
import { savePersonalArticle } from "@/lib/training/personalArticleClient";

const transcript = "What is a Dutch verb for postponing a meeting?";

vi.mock("@/components/training/wordlist/DraftWordAudio", () => ({ DraftWordAudio: () => null }));

vi.mock("@/lib/audio/useAzureDictation", () => ({
  useAzureDictation: (onText: (text: string) => void) => ({
    status: "idle", supported: true, toggle: () => onText(transcript), cancel: vi.fn(),
  }),
}));

vi.mock("@/lib/training/personalArticleClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/training/personalArticleClient")>()),
  savePersonalArticle: vi.fn(),
}));

vi.mock("@/lib/platform/platformV2Http", () => ({
  authenticatedJsonHeaders: async () => ({}),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

it("retries the failed turn with its original intent and keeps the next draft", async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ error: "provider_timeout" }, { status: 502 }))
    .mockResolvedValueOnce(Response.json({
      mode: "provider", message: "Here is a definition.", suggestions: [],
      feedback: { ref: "test-ref", journey: "draft" },
    }))
    .mockImplementation(async () => Response.json({ saved: true }));
  vi.stubGlobal("fetch", request);
  render(<PersonalCardAssistant
    word="uitstellen" definition="" languageCode="nl" interfaceLanguage="en"
    senseKey="draft" ordinal={1} onClose={() => {}} onApply={() => {}}
  />);

  fireEvent.click(screen.getByRole("button", { name: "Prompts" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Suggest a definition" }));
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("alert");
  const composer = screen.getByRole("textbox", { name: "Message to the assistant" });
  fireEvent.change(composer, { target: { value: "My next question" } });
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));

  await screen.findByText("Here is a definition.");
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual(JSON.parse(request.mock.calls[0][1].body));
  expect(screen.getAllByText("Suggest a definition")).toHaveLength(1);
  expect(composer).toHaveValue("My next question");
  expect(screen.queryByRole("alert")).toBeNull();

  const first = new Headers(request.mock.calls[0][1].headers);
  const retry = new Headers(request.mock.calls[1][1].headers);
  const traceId = first.get("X-Dilum-Assistant-Trace");
  const attemptId = first.get("X-Dilum-Assistant-Attempt");
  const retryId = retry.get("X-Dilum-Assistant-Attempt");
  expect(retry.get("X-Dilum-Assistant-Trace")).toBe(traceId);
  expect(retryId).not.toBe(attemptId);

  fireEvent.click(screen.getByRole("button", { name: "Unhelpful answer" }));
  expect(screen.getByRole("checkbox", { name: "Attach chat history to this feedback" })).toBeChecked();
  await waitFor(() => expect(screen.getByRole("button", { name: "Send feedback" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  expect(JSON.parse(request.mock.calls[3][1].body)).toMatchObject({
    history: [
      { question: "Suggest a definition", traceId, attemptId, failure: "provider_timeout" },
      { question: "Suggest a definition", traceId, attemptId: retryId, answer: "Here is a definition." },
    ],
  });
});

it("applies a headword to an empty card and saves it with the suggested definition", async () => {
  vi.mocked(savePersonalArticle).mockResolvedValue({ids:["saved-id"],revision:"saved-revision"});
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    mode: "provider", message: "Here is a draft.",
    suggestions: [
      { kind: "headword", text: "uitstellen" },
      { kind: "headword", text: "opschuiven" },
      { kind: "definition", text: "iets op een later moment laten gebeuren" },
      { kind: "partOfSpeech", text: "ww" },
    ],
  })));

  function EmptyDraft() {
    const [draft, setDraft] = React.useState({ word: "", definition: "" });
    return <PersonalDictionaryEntryDraft
      {...draft} onChange={(patch) => setDraft((previous) => ({...previous, ...patch}))}
      languageCode="nl" interfaceLanguage="en" mobile={false} assistantAvailable
      onClose={() => {}} onRead={() => {}} onSaved={() => {}}
    />;
  }

  render(<EmptyDraft />);
  fireEvent.click(screen.getByRole("button", { name: "Ask AI" }));
  const composer = screen.getByRole("textbox", { name: "Message to the assistant" });
  fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
  expect(composer).toHaveValue(transcript);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));

  const [applyWord, applyAlternative, applyDefinition] = await screen.findAllByRole("button", { name: "Use" });
  fireEvent.click(applyWord);
  expect(applyAlternative).toBeDisabled();
  fireEvent.click(applyDefinition);
  fireEvent.click(screen.getByRole("button", { name: "Save meaning" }));

  await waitFor(() => expect(savePersonalArticle).toHaveBeenCalledWith(expect.objectContaining({
    headword: "uitstellen",
    partOfSpeech: "ww",
    senses: [expect.objectContaining({ definition: "iets op een later moment laten gebeuren" })],
  })));
});

it("sends the visible starter directly", async () => {
  const request = vi.fn().mockResolvedValue(Response.json({
    mode: "provider", message: "Here is a definition.", suggestions: [],
  }));
  vi.stubGlobal("fetch", request);
  render(<PersonalCardAssistant
    word="uitstellen" definition="" languageCode="nl" interfaceLanguage="en"
    senseKey="draft" ordinal={1} onClose={() => {}} onApply={() => {}}
  />);
  fireEvent.click(screen.getByRole("button", { name: "Suggest a definition" }));
  await screen.findByText("Here is a definition.");
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
    question: "Suggest a definition", intent: "fill",
  });
});

it("quotes a proposal in the composer and leaves sending to the learner", async () => {
  const request = vi.fn().mockImplementation(async () => Response.json({
    mode: "provider", message: "Here is a draft.", searched: true, sources: [],
    suggestions: [{ kind: "definition", text: "iets op een later moment laten gebeuren" }],
  }));
  vi.stubGlobal("fetch", request);
  render(<PersonalCardAssistant
    word="uitstellen" definition="" languageCode="nl" interfaceLanguage="en"
    senseKey="draft" ordinal={1} onClose={() => {}} onApply={() => {}}
  />);

  const composer = screen.getByRole("textbox", { name: "Message to the assistant" });
  expect(composer).toHaveAttribute("placeholder", "Choose a prompt with + or dictate your request.");
  fireEvent.click(screen.getByRole("button", { name: "Suggest a definition" }));
  await screen.findByRole("button", { name: "Quote" });
  expect(composer).toHaveAttribute("placeholder", "Add a detail or ask a follow-up…");
  expect(screen.queryByText("No matches in the accessible dictionaries for this learning language.")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Quote" }));
  expect(composer).toHaveValue("> iets op een later moment laten gebeuren\n\n");
  fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
  expect(composer).toHaveValue("> iets op een later moment laten gebeuren\n\n" + transcript);
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(JSON.parse(request.mock.calls[1][1].body).question).toBe("> iets op een later moment laten gebeuren\n\n" + transcript);
});

it("emphasizes model-selected phrases and known words while rendering other text literally", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    mode: "provider",
    message: "Try uitstellen. **Put it off** until later. <script>ignored</script>",
    suggestions: [],
  })));
  render(<PersonalCardAssistant
    word="uitstellen" definition="" languageCode="nl" interfaceLanguage="en"
    senseKey="draft" ordinal={1} onClose={() => {}} onApply={() => {}}
  />);

  fireEvent.click(screen.getByRole("button", { name: "Suggest a definition" }));
  expect(await screen.findByText("Put it off", { selector: "strong" })).toBeInTheDocument();
  expect(screen.getByText("uitstellen", { selector: "strong" })).toBeInTheDocument();
  expect(screen.getByText(/<script>ignored<\/script>/)).toBeInTheDocument();
  expect(screen.getByRole("log").querySelector("script")).toBeNull();
});

it("keeps the search composer available after an off-topic reply without offering a card", async () => {
  const message = "What word would you like to look up?";
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    mode: "provider", message, outOfScope: true, suggestions: [],
  })));
  const chat = { id: "scope", word: "", category: "headwords", scope: "", language: "nl", turns: [], draft: "" };
  render(<PersonalCardAssistant
    word="" definition="" languageCode="nl" interfaceLanguage="en" senseKey={chat.id} ordinal={1}
    discovery={{ chat, storageKey: "scope", startSearch: false, category: "headwords", scope: "",
      onClear: vi.fn(), onSelect: vi.fn(), onDraft: vi.fn() }}
    onClose={() => {}} onApply={() => {}}
  />);

  const composer = screen.getByRole("textbox", { name: "Message to the assistant" });
  fireEvent.change(composer, { target: { value: "Solve an equation." } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText(message);
  expect(screen.queryByRole("button", { name: "Suggest a card for the meaning we discussed" })).toBeNull();
  expect(composer).toBeEnabled();
});

it("reuses a lost reply's operation id and disables another retry after replay", async () => {
  const transport = vi.fn()
    .mockRejectedValueOnce(new TypeError("network interrupted"))
    .mockResolvedValueOnce(Response.json({ error: "assistant_operation_already_used" }, { status: 409 }));
  render(<PersonalCardAssistant
    word="afspraak" definition="" languageCode="nl" interfaceLanguage="en"
    senseKey="replay" ordinal={1} requestReply={transport} onClose={() => {}} onApply={() => {}}
  />);
  fireEvent.click(screen.getByRole("button", { name: "Suggest a definition" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByText("This request was already processed. The reply could not be shown here.");
  expect(transport).toHaveBeenCalledTimes(2);
  const first = new Headers(transport.mock.calls[0][0].headers).get("X-Dilum-Operation-Id");
  expect(first).toBeTruthy();
  expect(new Headers(transport.mock.calls[1][0].headers).get("X-Dilum-Operation-Id")).toBe(first);
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});

it.each([false, true])("applies a generated Dutch noun and its article together (headword first: %s)", async headwordFirst => {
  vi.mocked(savePersonalArticle).mockResolvedValue({ids:["noun-id"],revision:"saved-revision"});
  const initialConversation: AssistantSnapshot = {
    searchTurnCount: 0,
    draft: "",
    turns: [{
      question: "What is a Dutch word for a route to avoid traffic?",
      reply: { mode: "provider", message: "Here is a draft.", cardDraft: true, suggestions: [
        { kind: "headword", text: "sluiproute" },
        { kind: "definition", text: "route om druk verkeer te vermijden" },
        { kind: "example", text: "Ze reden via een sluiproute naar huis." },
        { kind: "nounArticle", text: "de" },
        { kind: "partOfSpeech", text: "zn" },
      ] },
    }],
  };

  function DraftFromSearch() {
    const [draft, setDraft] = React.useState({ word: "", definition: "" });
    return <PersonalDictionaryEntryDraft
      {...draft} onChange={patch => setDraft(previous => ({...previous, ...patch}))}
      initialConversation={initialConversation}
      languageCode="nl" interfaceLanguage="en" mobile={false} assistantAvailable
      onClose={() => {}} onRead={() => {}} onSaved={() => {}}
    />;
  }

  render(<DraftFromSearch />);
  const applyAll = await screen.findByRole("button", { name: "Apply all" });
  expect(screen.getByText("de sluiproute", { exact: true })).toBeInTheDocument();
  if (headwordFirst) {
    fireEvent.click(screen.getAllByRole("button", { name: "Use" })[0]);
    expect(screen.getByRole("button", { name: "Article" })).toHaveTextContent("de");
  }
  fireEvent.click(applyAll);
  expect(screen.getByRole("button", { name: "Article" })).toHaveTextContent("de");
  fireEvent.click(screen.getByRole("button", { name: "Save meaning" }));
  await waitFor(() => expect(savePersonalArticle).toHaveBeenCalledWith(expect.objectContaining({
    headword: "sluiproute", partOfSpeech: "zn", article: "de",
    senses: [expect.objectContaining({
      definition: "route om druk verkeer te vermijden",
      fields: [expect.objectContaining({ kind: "example", text: "Ze reden via een sluiproute naar huis." })],
    })],
  })));
});

it("offers to turn a prose-only reply into a card in an unfinished editor", async () => {
  const requestReply = vi.fn()
    .mockResolvedValueOnce(Response.json({
      mode: "provider", message: "A Dutch word for that is sluiproute.", suggestions: [],
    }))
    .mockResolvedValueOnce(Response.json({
      mode: "provider", message: "Here are the fields.", suggestions: [
        { kind: "headword", text: "sluiproute" },
        { kind: "definition", text: "route om druk verkeer te vermijden" },
      ],
    }));
  render(<PersonalCardAssistant
    word="" definition="" languageCode="nl" interfaceLanguage="en"
    senseKey="draft" ordinal={1} requestReply={requestReply} onClose={() => {}} onApply={() => {}}
  />);
  fireEvent.change(screen.getByRole("textbox", { name: "Message to the assistant" }), {
    target: { value: "What is a Dutch word for a route to avoid traffic?" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));

  fireEvent.click(await screen.findByRole("button", { name: "Suggest a card for the meaning we discussed" }));
  expect(await screen.findByRole("button", { name: "Apply all" })).toBeInTheDocument();
  expect(JSON.parse(requestReply.mock.calls[1][0].body)).toMatchObject({
    intent: "draft-in-editor",
    history: expect.arrayContaining([
      { role: "assistant", text: "A Dutch word for that is sluiproute." },
    ]),
  });
});

it("shows missing-field prompts inside the composer only while it is empty", async () => {
  const action = "Suggest a part of speech";
  const intent = "partOfSpeech";
  const request = vi.fn().mockImplementation(async () => Response.json({
    mode: "provider", message: "Hier is wat uitleg.", suggestions: [],
  }));
  vi.stubGlobal("fetch", request);
  const definition = "een boek om notities te maken";
  render(<PersonalCardAssistant word="notitieboek" definition={definition} languageCode="nl" interfaceLanguage="en"
    senseKey="follow-up" ordinal={1} article={{ partOfSpeech: null, senses: [{ definition, fields: [] }] }}
    onClose={() => {}} onApply={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Suggest a definition" }));
  expect(await screen.findByRole("button", { name: "Suggest an example" })).toBeEnabled();
  const composer = screen.getByRole("textbox", { name: "Message to the assistant" });
  expect(composer.closest("form")).toContainElement(screen.getByRole("button", { name: action }));
  fireEvent.change(composer, { target: { value: "My unfinished follow-up" } });
  expect(screen.queryByRole("button", { name: action })).not.toBeInTheDocument();
  fireEvent.change(composer, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Prompts" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Suggest an example" }));
  expect(composer).toHaveValue("Suggest an example");
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.change(composer, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: action }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({ intent, question: action });
});

it("keeps a clarification actionable without pushing an unconfirmed draft", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    mode: "provider", message: "Do you mean a sofa or a financial institution?",
    needsClarification: true, suggestions: [],
  })));
  render(<PersonalCardAssistant word="bank" definition="" languageCode="nl" interfaceLanguage="en"
    senseKey="clarification" ordinal={1} onClose={() => {}} onApply={() => {}} />);
  const composer = screen.getByRole("textbox", { name: "Message to the assistant" });
  fireEvent.change(composer, { target: { value: "Create a card for bank." } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText("Do you mean a sofa or a financial institution?");
  expect(screen.queryByRole("button", { name: "Suggest a card for the meaning we discussed" })).toBeNull();
  expect(composer).toBeEnabled();
});

it("keeps a follow-up unsent until the newly selected meaning is ready", async () => {
  const request = vi.fn(async (_init: RequestInit) => Response.json({
    mode: "provider", message: "About the new meaning.", suggestions: [],
  }));
  const common = {
    word:"bank", definition:"", languageCode:"nl", interfaceLanguage:"en", senseKey:"nl", ordinal:1,
    onClose: vi.fn(), onApply: vi.fn(), requestReply: request,
  };
  const chat = {
    active: true, destinationLabel:"Library", translationLanguage:"en", onSelect:vi.fn(), onOpenCollection:vi.fn(),
    context: {
      query:"bank",scope:"All",word:"bank",languageCode:"nl",definition:"",ordinal:null,translation:null,
      entryId:null, pendingMeaning:true, searchCategory:"headwords" as const,libraryScope:{dictionaryIds:null},
    },
  };
  const view = render(<PersonalCardAssistant {...common} globalChat={chat}/>);
  const composer = screen.getByRole("textbox", {name:"Message to the assistant"});
  fireEvent.change(composer, {target:{value:"How do I use this word?"}});
  expect(screen.getByRole("status",{name:"Loading details…"})).toBeVisible();
  expect(screen.getByRole("button", {name:"Send"})).toBeDisabled();
  fireEvent.keyDown(composer, {key:"Enter"});
  fireEvent.submit(composer.closest("form")!);
  expect(request).not.toHaveBeenCalled();
  expect(composer).toHaveValue("How do I use this word?");
  const context = {...chat.context, pendingMeaning:false, entryId:"new-entry", definition:"een zitmeubel"};
  view.rerender(<PersonalCardAssistant {...common} definition={context.definition} globalChat={{...chat,context}}/>);
  fireEvent.keyDown(composer, {key:"Enter"});
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(JSON.parse(String(request.mock.calls[0][0].body))).toMatchObject({
    definition:"een zitmeubel",screenContext:{entryId:"new-entry"},
  });
});

it("opens a name-only collection receipt by replaying its original confirmation", async () => {
  const operationId = "68100000-0000-4000-8000-000000000001";
  const id = "68100000-0000-4000-8000-000000000002";
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json({collectionId:id}));
  vi.stubGlobal("fetch", request);
  const open = vi.fn();
  render(<CollectionFromSelection userId="learner" language="nl" locale="ru" operationId={operationId}
    entries={[{entryId:id,dictionaryId:id,dictionary:"Dutch",word:"bank",definition:"seat"}]}
    saved="Для практики" onSaved={vi.fn()} onOpen={open}/>);
  const card = screen.getByRole("button",{name:"Открыть коллекцию · Для практики"});
  expect(card).toHaveTextContent("Для практики");
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(card);
  await waitFor(()=>expect(open).toHaveBeenCalledWith({id,name:"Для практики"},"nl"));
  expect(JSON.parse(String(request.mock.calls[0][1].body))).toEqual({operationId,language:"nl",name:"Для практики",entryIds:[id]});
});

it.each(["bank","fiets"])("carries the chosen collection only to the matching draft (%s)", async word => {
  const collections = ["First","Second"].map((name,index) => ({id:String(index),name,ownership:"owned",itemCount:0}));
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({mode:"collectionAddition", message:"Choose.",suggestions:[],
      collectionAddition:{collections,rows:[{term:"bank",status:"found",candidates:[{entryId:"seat",word:"bank",definition:"een zitmeubel",dictionary:"Demo",dictionaryId:"demo"}]}]}}))
    .mockResolvedValueOnce(Response.json({mode:"provider",message:"Draft ready.",suggestions:[],
      editorDraft:{word,definition:"definition",fields:[],partOfSpeech:"zn",article:"de",kind:"word"}}));
  const openDraft = vi.fn();
  render(<PersonalCardAssistant userId="owner" word="" definition="" languageCode="nl" interfaceLanguage="en"
    senseKey="nl" ordinal={1} onClose={vi.fn()} onApply={vi.fn()} requestReply={request}
    globalChat={{active:true,context:null,destinationLabel:"Library",translationLanguage:"en",onSelect:vi.fn(),
      onOpenCollection:vi.fn(),onEditorDraft:openDraft}}/>);
  const composer = screen.getByRole("textbox",{name:"Message to the assistant"});
  function send(text:string) {
    fireEvent.change(composer,{target:{value:text}});
    fireEvent.keyDown(composer,{key:"Enter"});
  }
  send("Add bank to a collection");
  fireEvent.click(await screen.findByRole("radio",{name:"Second"}));
  send("Create the personal card");
  await waitFor(() => expect(openDraft).toHaveBeenCalledOnce());
  expect(openDraft.mock.calls[0][0].collectionTarget).toEqual(word === "bank"
    ? {collections:[collections[1]],selectedCollectionId:"1"} : undefined);
});

it("omits collection controls when none of the terms can be added", () => {
  render(<CollectionAddition userId="owner" operationId="operation" language="nl" locale="en"
    preview={{collections:[{id:"target",name:"Practice",ownership:"owned",itemCount:0}],
      rows:[{term:"missing term",status:"missing",candidates:[]}]}}
    onSubmit={vi.fn()} onSaved={vi.fn()} onOpen={vi.fn()}/>);
  expect(screen.getByText("missing term")).toBeVisible();
  expect(screen.queryByText("Practice")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it("offers the current personal meaning's editor and note without reusing the action on another card", async () => {
  const request = vi.fn(async (_init: RequestInit) => Response.json({
    mode: "provider", message: "Bank here means a sofa.", offerNote: true, suggestions: [],
  }));
  const common = { word:"bank", definition:"een zitmeubel", languageCode:"nl", interfaceLanguage:"en",
    senseKey:"nl", ordinal:1, onClose:vi.fn(), onApply:vi.fn(), requestReply:request };
  const chat = { active:true, destinationLabel:"Training", translationLanguage:"en", onSelect:vi.fn(),
    onOpenCollection:vi.fn(), onNote:vi.fn(), context:{entryId:"seat", word:"bank", definition:"een zitmeubel",
      ordinal:2, languageCode:"nl", translation:"sofa", query:"", scope:"", searchCategory:"headwords" as const,
      libraryScope:{dictionaryIds:null}, editable:true, onEditPersonal:vi.fn(), cardSide:"back" as const,
      examples:["Wij zitten op de bank."]} };
  const view = render(<PersonalCardAssistant {...common} globalChat={chat}/>);
  const composer = screen.getByRole("textbox", {name:"Message to the assistant"});
  fireEvent.change(composer, {target:{value:"What does the example mean?"}});
  fireEvent.click(screen.getByRole("button", {name:"Send"}));
  const edit = await screen.findByRole("button", {name:"Edit card · bank"});
  const note = {name:"Add reply to my note"};
  expect(screen.getByRole("button", note)).toBeEnabled();
  expect(JSON.parse(String(request.mock.calls[0][0].body)).screenContext).toMatchObject({
    editable:true, cardSide:"back", examples:chat.context.examples, entryId:"seat",
  });
  fireEvent.click(edit);
  expect(chat.context.onEditPersonal).toHaveBeenCalledOnce();
  view.rerender(<PersonalCardAssistant {...common} globalChat={{...chat, context:{...chat.context,editable:false}}}/>);
  expect(screen.queryByRole("button", {name:"Edit card · bank"})).toBeNull();
  expect(screen.getByRole("button", note)).toBeEnabled();
  view.rerender(<PersonalCardAssistant {...common} globalChat={{...chat, context:{...chat.context,entryId:"money"}}}/>);
  expect(screen.queryByRole("button", {name:"Edit card · bank"})).toBeNull();
  expect(screen.queryByRole("button", note)).toBeNull();
});

it("appends dictation up to the global composer's input limit without truncating the draft", () => {
  render(<PersonalCardAssistant word="" definition="" languageCode="nl" interfaceLanguage="en"
    senseKey="global" ordinal={1} onClose={vi.fn()} onApply={vi.fn()} globalChat={{
      active: true, context: null, destinationLabel: "Library", translationLanguage: "en",
      onSelect: vi.fn(), onOpenCollection: vi.fn(),
    }} />);
  const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message to the assistant" });
  const draft = "a".repeat(input.maxLength - 8);
  fireEvent.change(input, { target: { value: draft } });
  fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
  expect(input).toHaveValue(draft + " " + transcript.slice(0, 7));
});

it.each(["close", "navigate"])("keeps a late feedback reply in chat after %s", async change => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  const common = { word:"", definition:"", languageCode:"nl", interfaceLanguage:"en",
    senseKey:"global", ordinal:1, onClose:vi.fn(), onApply:vi.fn(), requestReply:() => pending };
  const chat = { active:true, context:null, destinationLabel:"Statistics", translationLanguage:"en",
    onSelect:vi.fn(), onOpenCollection:vi.fn(), onOpenFeedback:vi.fn() };
  const view = render(<PersonalCardAssistant {...common} globalChat={chat}/>);
  fireEvent.change(screen.getByRole("textbox", { name:"Message to the assistant" }), {target:{value:"Report a bug"}});
  fireEvent.click(screen.getByRole("button", {name:"Send"}));
  const next = {...chat, active:change !== "close", destinationLabel:change === "navigate" ? "Library" : "Statistics"};
  view.rerender(<PersonalCardAssistant {...common} globalChat={next}/>);
  await act(async () => finish(Response.json({mode:"appGuidance", message:"Review your feedback.",
    suggestions:[], appAction:"open_feedback", feedbackDraft:"The example is missing."})));
  expect(chat.onOpenFeedback).not.toHaveBeenCalled();
  view.rerender(<PersonalCardAssistant {...common} globalChat={{...next,active:true}}/>);
  fireEvent.click(await screen.findByRole("button", {name:"Open feedback form"}));
  expect(chat.onOpenFeedback).toHaveBeenCalledWith("The example is missing.");
});

it("keeps selections independent for two pasted passages with overlapping words", async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({mode:"provider", message:"Choose words.", suggestions:[],
      passageDrafts:[{word:"bank", definition:"een zitmeubel", example:"Ik zit op de bank."}, {word:"deur", definition:"een ingang"}]}))
    .mockResolvedValueOnce(Response.json({mode:"provider", message:"Choose words.", suggestions:[],
      passageDrafts:[{word:"bank", definition:"een financiële instelling"}, {word:"geld", definition:"een betaalmiddel"}]}));
  const open = vi.fn();
  render(<PersonalCardAssistant userId="owner" word="" definition="" languageCode="nl" interfaceLanguage="en"
    senseKey="global" ordinal={1} onClose={vi.fn()} onApply={vi.fn()} requestReply={request}
    globalChat={{active:true,context:null,destinationLabel:"Library",translationLanguage:"en",onSelect:vi.fn(),
      onOpenCollection:vi.fn(),onEditorDrafts:open}}/>);
  const composer = screen.getByRole("textbox", {name:"Message to the assistant"});
  function send(text: string) {
    fireEvent.change(composer,{target:{value:text}});
    fireEvent.keyDown(composer,{key:"Enter"});
  }
  const passage = "Ik zit op de bank. De deur staat open.";
  fireEvent.paste(composer, {clipboardData:{getData:() => passage}});
  send(passage);
  fireEvent.click(await screen.findByRole("checkbox", {name:"bank"}));
  send("Ik breng geld naar de bank. Het is er druk.");
  fireEvent.click(await screen.findByRole("checkbox", {name:"geld"}));
  const buttons = screen.getAllByRole("button", {name:"Open selected drafts"});
  fireEvent.click(buttons[1]);
  fireEvent.click(buttons[0]);
  expect(JSON.parse(request.mock.calls[0][0].body).pastedPassage).toBe(true);
  expect(JSON.parse(request.mock.calls[1][0].body).pastedPassage).toBeUndefined();
  const [second, first] = open.mock.calls;
  expect(second[0]).toEqual([expect.objectContaining({word:"geld", definition:"een betaalmiddel"})]);
  expect(first[0]).toEqual([expect.objectContaining({word:"bank", definition:"een zitmeubel",
    fields:[{kind:"example",text:"Ik zit op de bank."}]})]);
  expect(first[1]).toBe("nl");
  expect(first[2]).not.toBe(second[2]);
});

it("pastes complete subtitles beyond the message limit and names their collection before opening drafts", async () => {
  const request = vi.fn().mockResolvedValue(Response.json({mode:"provider",message:"Choose words.",suggestions:[],
    importSource:{kind:"subtitles", title:"De brug"}, passageDrafts:[{word:"brug",definition:"een verbinding"}]}));
  const open = vi.fn();
  render(<PersonalCardAssistant userId="owner" word="" definition="" languageCode="nl" interfaceLanguage="en"
    senseKey="global" ordinal={1} onClose={vi.fn()} onApply={vi.fn()} requestReply={request}
    globalChat={{active:true,context:null,destinationLabel:"Library",translationLanguage:"en",onSelect:vi.fn(),
      onOpenCollection:vi.fn(),onEditorDrafts:open}}/>);
  const input = screen.getByRole("textbox",{name:"Message to the assistant"});
  const cue = "00:00:00.000 --> 00:00:02.500\nDe brug is open.\n\n";
  const raw = "WEBVTT\n\n"+cue.repeat(160)+"00:00:04.000 --> 00:00:06.000\nMijn laatste zin.";
  fireEvent.paste(input,{clipboardData:{getData:()=>raw}});
  expect(input).toHaveValue(raw);
  fireEvent.keyDown(input,{key:"Enter"});
  fireEvent.click(await screen.findByRole("checkbox",{name:"brug"}));
  expect(JSON.parse(request.mock.calls[0][0].body).question).toBe(raw);
  const name = screen.getByRole("textbox",{name:"Collection name"});
  const button = screen.getByRole("button",{name:"Open selected drafts"});
  expect(name).toHaveValue("De brug");
  fireEvent.change(name,{target:{value:"  "}});
  expect(button).toBeDisabled();
  fireEvent.change(name,{target:{value:"Mijn film"}});
  fireEvent.click(button);
  expect(open.mock.calls[0][3]).toMatchObject({name:"Mijn film",source:"subtitles",materialTitle:"De brug"});
  expect(name).toHaveAttribute("readonly");
  fireEvent.change(input,{target:{value:"Keep this draft"}});
  fireEvent.paste(input,{clipboardData:{getData:()=> "WEBVTT\n\n"+cue.repeat(4000)}});
  expect(input).toHaveValue("Keep this draft");
  expect(screen.getByText(/These subtitles are too long/)).toBeVisible();
});
