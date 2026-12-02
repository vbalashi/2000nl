/** @vitest-environment node */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/library/card-assistant/route";

const recordLookup = vi.hoisted(() => vi.fn());
const soupId = "68100000-0000-4000-8000-000000000011";
const ladleId = "68100000-0000-4000-8000-000000000012";
function batchRows(terms: string[]) {
  return terms.map(term => ({term, candidates: ["soep","soeplepel"].includes(term) ? [{
    entryId: term === "soep" ? soupId : ladleId, dictionaryId:"68100000-0000-4000-8000-000000000013",
    dictionary:"Demo", word:term, definition:"A dictionary definition.",
  }] : []}));
}
const catalogRpc = vi.hoisted(() => vi.fn());
const progressRead = vi.hoisted(() => vi.fn());

vi.mock("@/lib/platform/assistantAccess", () => ({
  readAssistantAccess: vi.fn(),
  withAssistantAllowance: async (_: Request, __: string, work: (auth: unknown) => Promise<Response>) => work({ user: { id: "test-user" }, principal: { userId: "test-user" }, supabase: { rpc: catalogRpc } }),
}));
vi.mock("@/lib/platform/serverSupabase", () => ({
  jsonNoStore: (body: unknown, status = 200) => Response.json(body, { status }),
  getPlatformServiceSupabase: () => ({
    supabase: {
      rpc: (name: string, args: unknown) => {
        const override = recordLookup(name, args);
        if (!override && name === "assistant_collection_terms_v1") return {abortSignal: async () => ({data:batchRows((args as {p_terms:string[]}).p_terms),error:null})};
        if (override) return { abortSignal: async () => override };
        if (name === "assistant_unpractised_v1") return { abortSignal: progressRead };
        return {
          abortSignal: async () => ({
            data: { groups: [{ items: [
              { entry: { id: "soup", headword: "soep", summaryDefinition: "vloeibaar gerecht" }, dictionary: { id: "demo", name: "Demo" } },
              { entry: { id: "ladle", headword: "soeplepel", summaryDefinition: "grote lepel om soep op te scheppen" }, dictionary: { id: "demo", name: "Demo" } },
            ] }] },
          }),
        };
      },
    },
  }),
}));

beforeEach(() => {
  recordLookup.mockClear();
  vi.stubEnv("AZURE_OPENAI_API_KEY", "");
  vi.stubEnv("OPENAI_API_KEY", "test");
  vi.stubEnv("TRANSLATION_PROMPTS_JSON", JSON.stringify({
    "personal_card_search_v1.txt": "Return matched IDs as JSON.",
    "personal_card_editor_v1.txt": "Return draft suggestions as JSON.",
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function discover(matches?: unknown, reply: Record<string, unknown> = {}, intent = "find-meaning", nounArticle?: unknown, libraryScope?: unknown) {
  const provider = vi.fn().mockResolvedValueOnce(Response.json({
    choices: [{ message: { tool_calls: [{
      id: "lookup",
      function: { name: "search_library", arguments: '{"query":"soeplepel"}' },
    }] } }],
  })).mockResolvedValueOnce(Response.json({
    choices: [{ message: { content: JSON.stringify({ message: "A ladle is a soeplepel.", matches, ...reply }) } }],
  }));
  if (nounArticle !== undefined) provider.mockResolvedValueOnce(Response.json({
    choices: [{ message: { content: JSON.stringify({ nounArticle }) } }],
  }));
  vi.stubGlobal("fetch", provider);
  return POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method: "POST",
    body: JSON.stringify({
      libraryScope,
      word: "soep",
      definition: "",
      question: "What is the word for a soup ladle?",
      intent,
      languageCode: "nl",
      interfaceLanguage: "en",
    }),
  }));
}

it("rejects a provider answer without its required list of confirmed matches", async () => {
  const response = await discover();
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "invalid_answer" });
});

it("returns confirmed matches without adding unselected or fabricated sources", async () => {
  const response = await discover(["fabricated", "ladle", "ladle"]);
  expect(response.status).toBe(200);
  expect((await response.json()).sources.map((hit: { entryId: string }) => hit.entryId)).toEqual(["ladle"]);
});

it("preserves a valid empty match list", async () => {
  expect((await (await discover([])).json()).sources).toEqual([]);
});

it.each(["", "eigen keuze"])("only returns a valid headword for an empty draft (headword=%j)", async (word) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    choices: [{ message: { content: JSON.stringify({
      message: "Here is a draft.",
      suggestions: [
        { kind: "headword", text: "  op de hoogte houden  " },
        { kind: "headword", text: "line one\nline two" },
        { kind: "headword", text: "x".repeat(301) },
        { kind: "definition", text: "iemand blijven informeren" },
        { kind: "example", text: "Ik houd je op de hoogte." },
        { kind: "partOfSpeech", text: "expression" },
      ],
    }) } }],
  })));
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method: "POST",
    body: JSON.stringify({
      word, definition: "", question: "Help me draft an expression for keeping someone informed.",
      languageCode: "nl", interfaceLanguage: "en",
    }),
  }));

  expect(response.status).toBe(200);
  const { suggestions } = await response.json();
  expect(suggestions).toEqual([
    ...(word ? [] : [{ kind: "headword", text: "op de hoogte houden" }]),
    { kind: "definition", text: "iemand blijven informeren" },
    { kind: "example", text: "Ik houd je op de hoogte." },
    { kind: "partOfSpeech", text: "expression" },
  ]);
});

it.each(["find-meaning", "draft-from-search"])("passes a validated card draft through the search route (%s)", async (intent) => {
  const suggestions = [
    { kind: "headword", text: "soeplepel" },
    { kind: "definition", text: "grote lepel om soep op te scheppen" },
    { kind: "example", text: "Pak de soeplepel uit de la." },
    { kind: "partOfSpeech", text: "zn" },
    { kind: "nounArticle", text: "de" },
  ];
  const response = await discover(["ladle"], { suggestions }, intent);
  const reply = await response.json();
  expect(reply).toMatchObject({ cardDraft: true, suggestions, sources: [{ entryId: "ladle" }] });
  const repaired = await discover([], { cardDraft: true, suggestions: suggestions.slice(0, -1) }, intent, "de");
  expect(await repaired.json()).toMatchObject({ cardDraft: true, suggestions });
  const unresolved = await discover([], { cardDraft: true, suggestions: suggestions.slice(0, -1) }, intent, null);
  expect(unresolved.status).toBe(502);
  expect(await unresolved.json()).toMatchObject({ error: "invalid_answer" });
});

it.each(["existing", "new", "wrong definition language"])("prepares the personal editor for %s", async scenario => {
  const existing = scenario === "existing";
  const request = new NextRequest("http://localhost/api/library/card-assistant", {
    method:"POST", body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",
      interfaceLanguage:"en",word:"soeplepel",definition:"",question:"Create a personal card for this meaning."}),
  });
  const suggestions = [{kind:"headword",text:"de soeplepel"},{kind:"nounArticle",text:"de"},
    {kind:"definition",text:"een lepel voor soep"},{kind:"partOfSpeech",text:"zn"},{kind:"example",text:"Ik pak de soeplepel."}];
  const provider = vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{tool_calls:[{
    id:"draft",function:{name:"prepare_personal_card",arguments:JSON.stringify({word:"soeplepel",meaning:"a ladle"})},
  }]}}]}));
  if (scenario === "wrong definition language") {
    provider.mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify({
      message:"Checked.",matches:[],suggestions:suggestions.map(item =>
        item.kind === "definition" ? {...item,text:"половник для супа"} : item),
    })}}]}));
  }
  provider.mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify({
    message:"Checked.",matches:existing ? ["ladle"] : [], suggestions:existing ? [] : suggestions,
  })}}]}));
  vi.stubGlobal("fetch",provider);
  const response = await POST(request);
  expect(response.status).toBe(200);
  const reply = await response.json();
  expect(provider).toHaveBeenCalledTimes(scenario === "wrong definition language" ? 3 : 2);
  expect(recordLookup).toHaveBeenCalledTimes(1);
  if (existing) {
    expect(reply.sources[0].entryId).toBe("ladle");
    expect(reply.editorDraft).toBeUndefined();
  } else {
    expect(reply.editorDraft).toEqual({word:"soeplepel",definition:"een lepel voor soep",partOfSpeech:"zn",
      kind:"word",article:"de",fields:[{kind:"example",text:"Ik pak de soeplepel."}]});
  }
});

it.each([undefined, "example"])("binds explicit replacements and keeps add-example actions additive (%s)", async (intent) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    choices: [{ message: { content: JSON.stringify({
      message: "Here is a revision.",
      suggestions: [
        { kind: "example", text: "New second example", replaceExample: 2 },
        ...(!intent ? [{ kind: "example", text: "An invalid replacement", replaceExample: 3 }] : []),
      ],
    }) } }],
  })));
  const definition = "een lamp aan een muur";
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method: "POST",
    body: JSON.stringify({
      word: "wandlamp", definition, intent, question: intent ? "Suggest an example" : "Replace the second example",
      languageCode: "nl", interfaceLanguage: "en",
      article: { senses: [{ definition, fields: [
        { kind: "example", text: "First example" },
        { kind: "note", text: "A note between examples" },
        { kind: "example", text: "Second example" },
      ] }] },
    }),
  }));

  const reply = await response.json();
  expect(reply.suggestions).toEqual([
    { kind: "example", text: "New second example", ...(intent ? {} : { replaces: { ordinal: 2, text: "Second example" } }) },
  ]);
});

it.each([
  ["find-meaning", "I can help you find a word or expression or explain its meaning. What would you like to look up?"],
  [undefined, "I can help with this card. Which word, meaning or example would you like to work on?"],
])("replies with a localized redirect when the model marks an off-topic request (%s)", async (intent, message) => {
  const provider = vi.fn().mockResolvedValue(Response.json({
    choices: [{ message: { content: JSON.stringify({
      outOfScope: true,
      message: "Here is how to solve the equation.",
      cardDraft: true,
      suggestions: [{ kind: "definition", text: "Unrelated text" }],
    }) } }],
  }));
  vi.stubGlobal("fetch", provider);
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method: "POST",
    body: JSON.stringify({
      word: "Explain this equation",
      definition: "",
      question: "Solve 3x + 5 = 23.",
      languageCode: "nl",
      interfaceLanguage: "en",
      intent,
    }),
  }));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ mode: "provider", outOfScope: true, message, suggestions: [] });
  expect(provider).toHaveBeenCalledTimes(1);
  expect(JSON.parse(provider.mock.calls[0][1].body)).not.toHaveProperty("tool_choice");
});

it.each([
  ["Russian fields", "дело в шляпе", "Всё получилось.", "expression"],
  ["missing classification", "op de hoogte houden", "iemand blijven informeren", null],
])("does not offer a Dutch card draft with %s", async (_, headword, definition, classification) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    choices: [{ message: { content: JSON.stringify({
      message: "Вот вариант.",
      suggestions: [{ kind: "headword", text: headword },
        { kind: "definition", text: definition },
        ...(classification ? [{ kind: "partOfSpeech", text: classification }] : [])],
    }) } }],
  })));
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method: "POST",
    body: JSON.stringify({ word: "", definition: "", question: "Как насчёт русской поговорки?",
      languageCode: "nl", interfaceLanguage: "ru" }),
  }));
  expect((await response.json()).suggestions).toEqual([]);
});

it("requests fields in the first editor reply even with a runtime policy", async () => {
  const policy = await import("@/lib/platform/assistantPolicy");
  const runtimePolicy = vi.spyOn(policy, "readAssistantPolicy")
    .mockResolvedValue({ instructions: "Return only an explanation in the message.", revision: "a".repeat(64) });
  const suggestions = [
    { kind: "headword", text: "sluiproute" },
    { kind: "definition", text: "route om druk verkeer te vermijden" },
    { kind: "example", text: "Ze reden via een sluiproute naar huis." },
    { kind: "partOfSpeech", text: "zn" },
    { kind: "nounArticle", text: "de" },
  ];
  const provider = vi.fn().mockResolvedValue(Response.json({
    choices: [{ message: { content: JSON.stringify({
      message: "A fitting option is sluiproute.", cardDraft: true,
      suggestions: [{ ...suggestions[0], text: "de sluiproute" }, ...suggestions.slice(1)],
    }) } }],
  }));
  vi.stubGlobal("fetch", provider);
  try {
    const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
      method: "POST",
      body: JSON.stringify({
        word: "", definition: "", question: "I'm looking for a Dutch word for a route to avoid a traffic jam.",
        languageCode: "nl", interfaceLanguage: "en",
      }),
    }));
    expect(await response.json()).toMatchObject({ suggestions, policyRevision: "a".repeat(64) });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(JSON.parse(provider.mock.calls[0][1].body).messages[0].content).toMatch(
      /Return only an explanation.*[\s\S]*Application response contract[\s\S]*suggestions in this very reply[\s\S]*nounArticle/,
    );
  } finally {
    runtimePolicy.mockRestore();
  }
});

it.each([undefined, "", { message: "Unexpected value" }])("classifies unexpected provider content as an invalid answer (%j)", async (content) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    choices: [{ message: { content } }],
  })));
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method: "POST",
    body: JSON.stringify({
      word: "", definition: "", question: "Suggest a card for a water container.",
      languageCode: "nl", interfaceLanguage: "en",
    }),
  }));
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "invalid_answer" });
});

it.each([
  ["> zin hebben\n\nВ чём разница?", "Russian (ru)"],
  ["Составь карточку для deurbel.", "Russian (ru)"],
  ["Що означає deurbel?", "Ukrainian (uk)"],
  ["Найди все значения слова bank, связанные только с мебелью.", "Russian (ru)"],
  ["Wat betekent «найди все значения слова»?", "Dutch (nl)"],
  ["Знайди всі значення слова “найди”.", "Ukrainian (uk)"],
])("keeps conversational language separate from Dutch card fields (%s)", async (question, replyLanguageHint) => {
  const provider = vi.fn().mockResolvedValue(Response.json({
    choices: [{ message: { content: JSON.stringify({ message: "Which meaning?", needsClarification: true,
      suggestions: [{ kind: "definition", text: "een bel bij de deur" }] }) } }],
  }));
  vi.stubGlobal("fetch", provider);
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method: "POST",
    body: JSON.stringify({ word: "deurbel", definition: "", question, languageCode: "nl", interfaceLanguage: "en" }),
  }));
  expect(await response.json()).toMatchObject({ message: "Which meaning?", needsClarification: true, suggestions: [] });
  const { messages } = JSON.parse(provider.mock.calls[0][1].body);
  expect(JSON.parse(messages.at(-2).content)).toMatchObject({ language: "nl", replyLanguageHint });
});

it("fills the article when classification changes an existing Dutch headword to noun", async () => {
  const provider = vi.fn().mockResolvedValueOnce(Response.json({
    choices: [{ message: { content: JSON.stringify({
      message: "Het is een zelfstandig naamwoord.", suggestions: [{ kind: "partOfSpeech", text: "zn" }],
    }) } }],
  })).mockResolvedValueOnce(Response.json({
    choices: [{ message: { content: '{"nounArticle":"het"}' } }],
  }));
  vi.stubGlobal("fetch", provider);
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method: "POST",
    body: JSON.stringify({
      word: "notitieboek", definition: "een boek om notities te maken",
      question: "Suggest a part of speech", intent: "partOfSpeech", languageCode: "nl", interfaceLanguage: "en",
    }),
  }));
  expect(await response.json()).toMatchObject({ suggestions: [
    { kind: "partOfSpeech", text: "zn" }, { kind: "nounArticle", text: "het" },
  ] });
  expect(provider).toHaveBeenCalledTimes(2);
  const repair = JSON.parse(provider.mock.calls[1][1].body);
  expect(repair).not.toHaveProperty("tools");
  expect(JSON.parse(repair.messages[1].content)).toEqual({
    headword: "notitieboek", definition: "een boek om notities te maken",
  });
});

it("applies the visible collection and filters to initial and model-requested lookups", async () => {
  const material = { kind: "collection", id: "00000000-0000-4000-8000-000000000001", collectionType: "user" };
  const filters = { parts: ["noun"], article: "de" };
  const response = await discover([], {}, "find-meaning", undefined, { dictionaryIds: null, material, filters });
  expect(response.status).toBe(200);
  expect(recordLookup).toHaveBeenCalledTimes(2);
  for (const [, args] of recordLookup.mock.calls) {
    expect(args).toMatchObject({ p_user_id: "test-user", p_material: material, p_filters: filters });
  }
});

it("rejects malformed library context before any lookup", async () => {
  const response = await discover([], {}, "find-meaning", undefined, { material: { kind: "collection" } });
  expect(response.status).toBe(400);
  expect(recordLookup).not.toHaveBeenCalled();
});

it("sends the visible meaning and translation, then clears both on leaving the library", async () => {
  const complete = vi.fn(async (_url: string, _init: RequestInit) => Response.json({
    choices: [{message: {content: JSON.stringify({action:"explain", message: "Explanation", matches: []})}}],
  }));
  vi.stubGlobal("fetch", complete);
  const screens = [
    {screenLabel: "Library", word: "bank", definition: "een zitmeubel", screenContext: {
      entryId: "68100000-0000-4000-8000-000000000001", ordinal: 2, translation: "sofa", translationLanguage: "en",
      examples:["Wij zitten op de bank."], editable:false, cardSide:"front",
    }},
    {screenLabel: "Statistics", word: "", definition: ""},
  ];
  for (const screen of screens) {
    const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
      method: "POST",
      body: JSON.stringify({surface:"global",intent:"find-meaning",languageCode:"nl",interfaceLanguage:"en",
        question:"What does that mean?",history:[{role:"user",text:"Earlier we discussed money."}],...screen}),
    }));
    expect(response.status).toBe(200);
  }
  const inputs = complete.mock.calls.map(([,init]) => {
    const {messages} = JSON.parse(String(init.body));
    return JSON.parse(messages.at(-2).content);
  });
  expect(inputs[0]).toMatchObject({screenLabel:"Library",selectedMeaning:{
    entryId:screens[0].screenContext!.entryId,word:"bank",definition:"een zitmeubel",displayedTranslation:"sofa",translationLanguage:"en",ordinal:2,
    examples:["Wij zitten op de bank."],editable:false,cardSide:"front",
  }});
  expect(inputs[1]).toMatchObject({screenLabel:"Statistics",selectedMeaning:null});
});

it("keeps dictated note text and offers a draft only for an open meaning", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ message: "Черновик готов.", matches: [], noteDraft: "дома — диван, в парке — скамейка" }) } }],
  })));
  const body = {
    surface: "global", intent: "find-meaning", languageCode: "nl", interfaceLanguage: "ru",
    word: "bank", definition: "een zitmeubel",
    question: "Сохрани в заметку: дома — диван, в парке — скамейка.",
    screenContext: { entryId: "68100000-0000-4000-8000-000000000001" },
  };
  async function send(input: Record<string, unknown>) {
    const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
      method: "POST", body: JSON.stringify(input),
    }));
    expect(response.status).toBe(200);
    return response.json();
  }
  expect(await send(body)).toMatchObject({ noteDraft: "дома — диван, в парке — скамейка.", sources: [] });
  expect(await send({ ...body, screenContext: undefined })).not.toHaveProperty("noteDraft");
});

it("returns an example on its own and keeps the note action out of example replies", async () => {
  const example = "We zitten samen op de bank.";
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    choices: [{ message: { content: JSON.stringify({
      message: example, nextAction: "example",
      suggestions: [{ kind: "example", text: example }],
      noteDraft: "Unrelated note.",
    }) } }],
  })));
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method: "POST",
    body: JSON.stringify({
      surface: "global", intent: "find-meaning", languageCode: "nl", interfaceLanguage: "ru",
      word: "bank", definition: "een zitmeubel", question: "можешь пример добавить какой-нибудь,",
      screenContext: { entryId: "68100000-0000-4000-8000-000000000001" },
    }),
  }));
  expect(response.status).toBe(200);
  const reply = await response.json();
  expect(reply).toMatchObject({ exampleDraft: example, suggestions: [] });
  expect(reply).not.toHaveProperty("noteDraft");
  expect(reply).not.toHaveProperty("offerNote");
});

it("routes training management before applying selected-card actions or querying the dictionary", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    choices: [{ message: { content: JSON.stringify({
      task: "manageTraining", noteDraft: "unrelated", suggestions: [{ kind: "example", text: "bank" }],
    }) } }],
  })));
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method: "POST", body: JSON.stringify({
      surface: "global", intent: "global-request", languageCode: "nl", interfaceLanguage: "en",
      word: "bank", definition: "een zitmeubel", question: "Can you create a training for me?",
      screenContext: { entryId: "seat" },
    }),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ mode: "provider", outOfScope: true, suggestions: [],
    message: "This training action is unavailable in chat. Open Training to review your settings." });
  expect(recordLookup).not.toHaveBeenCalled();
});

it.each([
  ["exclude_meaning", "Mark both directions as known"],
  ["report_problem", "does not send it"],
])("explains %s without a dictionary lookup or user data mutation", async (topic, instruction) => {
  catalogRpc.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({choices:[{message:{tool_calls:[{
    id:"guide", function:{name:"explain_app_action", arguments:JSON.stringify({topic})}
  }]}}]})));
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method:"POST", body:JSON.stringify({ surface:"global", intent:"global-request",
      languageCode:"nl", interfaceLanguage:"en", question:"Where is this action?", word:"bank", definition:"seat" }),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({mode:"provider", message:expect.stringContaining(instruction), searched:false, suggestions:[]});
  expect(recordLookup).not.toHaveBeenCalled();
  expect(catalogRpc).not.toHaveBeenCalled();
});

const vocabularyCandidates = [
  {word:"kat",definition:"Een klein huisdier."},{word:"KAT",definition:"Duplicaat."},
  {word:"at",definition:"Een deel van een woord."},{word:"muis",definition:"Niet in de tekst."},
  {word:"vogel",definition:"Een dier met veren."},{word:"extract",definition:"Komt alleen voor in de opdracht."},
  {word:"карточки",definition:"Alleen instructie."},{word:"zit",definition:"Сидеть."},
];
const passageRequest = (question: string, screenContext?: Record<string,unknown>, languageCode = "nl", pastedPassage = false) =>
  POST(new NextRequest("http://localhost/api/library/card-assistant",{method:"POST",body:JSON.stringify({
    surface:"global",intent:"global-request",languageCode,interfaceLanguage:"en",question,word:"bank",definition:"seat",screenContext,pastedPassage,
  })}));

it.each([
  ["Extract words from: De kat ziet een vogel.","De kat ziet een vogel.","De kat ziet een vogel."],
  ["Извлеки слова из абзаца «De kat zit op de bank. De vogel vliegt.» Дай выбрать, какие сохранить в личные карточки.","De kat zit op de bank.","De vogel vliegt."],
  ["De kat zit op de bank. De vogel vliegt.","De kat zit op de bank.","De vogel vliegt."],
  ["‘Zie je de kat?’ ‘Ja, en ook de vogel.’","‘Zie je de kat?’","‘Ja, en ook de vogel.’"],
])("previews only distinct grounded passage items before any card is created (%s)", async (question,katExample,vogelExample) => {
  catalogRpc.mockClear();
  const provider=vi.fn().mockResolvedValue(Response.json({choices:[{message:{content:JSON.stringify({delegate:false,candidates:vocabularyCandidates})}}]}));
  vi.stubGlobal("fetch",provider);
  const response=await passageRequest(question,{entryId:"seat",cardSide:"front",examples:["Een ander voorbeeld."]},"nl-zzzzzzzzzz");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({mode:"provider",searched:false,suggestions:[],importSource:{kind:"text"},passageDrafts:[
    {word:"kat",definition:"Een klein huisdier.",example:katExample},{word:"vogel",definition:"Een dier met veren.",example:vogelExample},
  ]});
  const body=JSON.parse(provider.mock.calls[0][1].body);
  expect(body.response_format.json_schema.name).toBe("passage_vocabulary");
  expect(body.messages.at(-1).content).not.toContain("карточки");
  expect(provider).toHaveBeenCalledTimes(1);
  expect(recordLookup).not.toHaveBeenCalled();
  expect(catalogRpc).not.toHaveBeenCalled();
});

it.each([
  ["De kat ziet een vogel.",false],
  ["Wat betekent deze uitdrukking hier?",true],
])("classifies a single explicitly pasted sentence and preserves pasted questions (%s)",async(question,delegate)=>{
  const provider=vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify({delegate,candidates:vocabularyCandidates})}}]}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"action":"explain","message":"Dit is een zitmeubel.","example":null,"noteText":null}'}}]}));
  vi.stubGlobal("fetch",provider);
  const response=await passageRequest(question,{entryId:"seat",cardSide:"front"},"nl",true);
  expect(response.status).toBe(200);
  const reply=await response.json();
  if (delegate) expect(reply).toMatchObject({offerNote:true,message:"Dit is een zitmeubel."});
  else expect(reply.passageDrafts.map((draft:{word:string})=>draft.word)).toEqual(["kat","vogel"]);
  expect(JSON.parse(provider.mock.calls[0][1].body).response_format.json_schema.name).toBe("passage_vocabulary");
});

it("keeps the dialogue attribution and all later sentences after an explicit import colon",async()=>{
  const question="Извлеки слова из текста: “Waar is de brug?” vraagt de fietser. De brug staat open.";
  const provider=vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify({delegate:false,candidates:[
    {word:"fietser",definition:"Iemand die fietst."},{word:"open",definition:"Niet gesloten."},
  ]})}}]}));
  vi.stubGlobal("fetch",provider);
  const response=await passageRequest(question);
  expect((await response.json()).passageDrafts.map((draft:{word:string})=>draft.word)).toEqual(["fietser","open"]);
});

it("delegates a multi-sentence Dutch question to the selected card instead of importing it",async()=>{
  const provider=vi.fn()
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"delegate":true,"candidates":[]}'}}]}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"action":"explain","message":"Dit is een zitmeubel.","example":null,"noteText":null}'}}]}));
  vi.stubGlobal("fetch",provider);
  const response=await passageRequest("Ik snap het voorbeeld nog niet. Wat betekent bank hier?",{entryId:"seat",cardSide:"back",examples:[]});
  const reply=await response.json();
  expect(reply).toMatchObject({offerNote:true,message:"Dit is een zitmeubel."});
  expect(reply.passageDrafts).toBeUndefined();
});

it("keeps a dictionary definition search distinct from picking words out of a passage",async()=>{
  const provider=vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{tool_calls:[{id:"lookup",function:{
    name:"search_library",arguments:JSON.stringify({query:"soep",group:"definitions"}),
  }}]}}]})).mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"message":"Dictionary results.","matches":["soup"]}'}}]}));
  vi.stubGlobal("fetch",provider);
  const response=await passageRequest("Find words containing this text in their definitions: soep");
  expect((await response.json()).sources.map((hit:{entryId:string})=>hit.entryId)).toEqual(["soup"]);
  expect(recordLookup).toHaveBeenCalledWith("search_library_category_v1",expect.objectContaining({p_group:"definitions"}));
});

it("grounds a freely phrased import tool call in the quoted source excerpt",async()=>{
  const passage="De kat ziet een vogel.";
  const provider=vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{tool_calls:[{id:"words",function:{
    name:"explain_app_action",arguments:JSON.stringify({topic:"extract_words",passage,candidates:vocabularyCandidates}),
  }}]}}]}));
  vi.stubGlobal("fetch",provider);
  const response=await passageRequest("Could you pull some vocabulary out of this for me? «"+passage+"»");
  expect((await response.json()).passageDrafts.map((draft:{word:string})=>draft.word)).toEqual(["kat","vogel"]);
});

it.each(["list", "empty", "error"])("reads unpractised cards using the session principal and validated scope (%s)", async scenario => {
  const entry = {entryId:"seat", dictionaryId:"test", dictionary:"Example", word:"bank", definition:"een zitmeubel"};
  const entries = scenario === "list" ? [entry] : [];
  progressRead.mockResolvedValue({data:entries,error:scenario === "error" ? {} : null});
  const provider = vi.fn(async () => Response.json({choices:[{message:{tool_calls:[{
    id:"progress",function:{name:"list_unpractised_cards",arguments:"{}"}
  }]}}]}));
  vi.stubGlobal("fetch", provider);
  const scope = {dictionaryIds:["68100000-0000-4000-8000-000000000001"]};
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method:"POST", body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"en",
      question:"Which words have I never practised?",word:"bank",definition:"seat",userId:"wrong",libraryScope:scope}),
  }));
  expect(recordLookup).toHaveBeenCalledWith("assistant_unpractised_v1", {
    p_user_id:"test-user",p_language:"nl",p_dictionary_ids:scope.dictionaryIds,p_filters:{parts:[],article:null},p_material:null
  });
  expect(provider).toHaveBeenCalledTimes(1);
  const reply = await response.json();
  if (scenario === "error") {
    expect(response.status).toBe(502);
  } else {
    expect(response.status).toBe(200);
    expect(reply).toMatchObject({mode:"progress",sources:entries,suggestions:[]});
    expect(reply.message).toMatch(scenario === "empty" ? /^No meanings/ : /up to 10/);
  }
});

it.each([2,0,null])("previews only the existing selection, without reading it again (size %s)", async size => {
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json({choices:[{message:{tool_calls:[{
    id:"preview",function:{name:"prepare_collection_from_selection",arguments:"{}"}
  }]}}]})));
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method:"POST",body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"en",
      question:"Make a collection from those", word:"bank",definition:"seat",progressSelectionSize:size}),
  }));
  expect(response.status).toBe(200);
  const reply = await response.json();
  expect(reply.mode).toBe("collection");
  expect(reply.message).toMatch(size ? /choose a collection name/ : /at least one meaning/);
  expect(recordLookup).not.toHaveBeenCalled();
});

it.each(["matches", "empty", "error", "training", "training disabled", "training manage"])("reads the signed-in learner's collection catalog (%s)", async scenario => {
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_SHARING_ENABLED", "true");
  const forTraining = scenario.startsWith("training");
  const trainingDisabled = scenario === "training disabled";
  const trainingManage = scenario === "training manage";
  catalogRpc.mockClear();
  const rows = ["owned", "received"].map((ownership, index) => ({
    id: "68100000-0000-4000-8000-00000000000" + (index + 1), name: "Seats", ownership,
    itemCount: index + 1, createdAt: "2026-01-01T00:00:00Z", isShared: ownership === "received", labelIds: [],
  }));
  catalogRpc.mockReturnValue({ abortSignal: async () => ({
    data: { revision: 1, collections: forTraining || scenario === "matches" ? rows : [], nextCursor: null },
    error: scenario === "error" ? {} : null,
  }) });
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
    const name = forTraining ? "route_training_request" : "search_collections";
    expect(JSON.parse(init.body).tools.some((tool: {function: {name: string}}) => tool.function.name === name)).toBe(true);
    return Response.json({choices:[{message:{tool_calls:[{id:"find",function:{name,arguments:forTraining ? JSON.stringify({action:trainingManage ? "manage" : "create"}) : '{"query":"Seat"}'}}]}}]});
  }));
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method:"POST",body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"en",
      question:trainingManage ? "Can you add this word to my training?" : forTraining ? "Can you create a training for me?" : "Find my collection Seats",
      word:"bank",definition:"seat",canPrepareTraining:forTraining && !trainingDisabled,
      screenContext:{entryId:rows[0].id,ordinal:1}}),
  }));
  expect(recordLookup).not.toHaveBeenCalled();
  if (trainingDisabled || trainingManage) {
    expect(catalogRpc).not.toHaveBeenCalled();
    expect(await response.json()).toMatchObject({mode:"provider", outOfScope:true});
    return;
  }
  expect(catalogRpc).toHaveBeenCalledWith("read_personal_collection_catalog_v2", {
    p_query:forTraining ? "" : "Seat",p_language_code:"nl",p_ownership:"all",p_sort:"name",p_scope:"all",p_label_id:null,p_cursor:null,p_limit:10,
  });
  const reply = await response.json();
  if (scenario === "error") expect(response.status).toBe(502);
  else expect(reply).toMatchObject({mode:"collectionSearch", collections:scenario === "empty" ? [] :
    rows.map(({id,name,ownership,itemCount}) => ({id,name,ownership,itemCount}))});
});

it.each(["mix","parts","unavailable"])("diagnoses the current draft with account-scoped availability (%s)", async scenario => {
  const listId = "68100000-0000-4000-8000-000000000001";
  const values = {dueToday:0,totalReviews:0,newCards:2,studyDay:"2026-12-01",timezone:"UTC",asOf:"2026-12-01T10:00:00Z"};
  catalogRpc.mockClear().mockImplementation((_name, scope) => ({abortSignal:async () => ({
    data:{...values,newCards:scope.p_training_filter.partOfSpeech ? 0 : 2}, error:scenario==="unavailable" ? {} : null,
  })}));
  const provider = vi.fn(async (_url, init) => {
    const input=JSON.parse(init.body);
    if(input.tools) {
      expect(input.tools.map((tool:{function:{name:string}})=>tool.function.name)).toContain("diagnose_training");
      return Response.json({choices:[{message:{tool_calls:[{id:"check",function:{name:"diagnose_training",arguments:"{}"}}]}}]});
    }
    const observation=JSON.parse(input.messages.findLast((message:{role:string})=>message.role==="tool").content);
    if(scenario==="unavailable") expect(observation.status).toBe("unavailable");
    else expect(observation).toMatchObject({eligibleBeforeSessionLimit:0,alternative:{
      change:scenario==="mix"?"cardFilter=both":"clear part-of-speech filter",eligible:2,
    }});
    return Response.json({choices:[{message:{content:JSON.stringify({message:"Checked.", advice:"Try this change."})}}]});
  });
  vi.stubGlobal("fetch",provider);
  const draft={scenarioId:"understanding",modes:["word-to-definition"],cardFilter:scenario==="parts"?"both":"review",
    listValue:"user:"+listId,sessionSize:10,newReviewRatio:2,dateWindow:"all",sourceValue:"all",...(scenario==="parts"?{partOfSpeech:["zn"]}:{})};
  const response=await POST(new NextRequest("http://localhost/api/library/card-assistant",{method:"POST",
    body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"en",word:"",definition:"",
      question:"Why is this training empty?",trainingScreen:{recipe:{languageCode:"nl",draft}}})}));
  expect(response.status).toBe(200);
  expect((await response.json()).message).toBe("Checked.\n\nTry this change.");
  expect(catalogRpc).toHaveBeenCalledTimes(scenario==="parts"?2:1);
  expect(catalogRpc).toHaveBeenCalledWith("read_training_recipe_availability_v1",expect.objectContaining({p_user_id:"test-user",p_list_id:listId}));
});

it("previews exact meanings, duplicate inputs and misses without writing", async () => {
  const collectionId = "68100000-0000-4000-8000-000000000001";
  catalogRpc.mockClear().mockReturnValue({abortSignal:async()=>({data:{
    revision:1, nextCursor:null, collections:[{id:collectionId,name:"Practice",ownership:"owned",itemCount:0,
      createdAt:"2026-01-01T00:00:00Z",isShared:false,labelIds:[]}],
  },error:null})});
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({choices:[{message:{tool_calls:[{
    id:"append",function:{name:"prepare_collection_addition",arguments:JSON.stringify({
      collectionQuery:"Practice",terms:["soep","Soep","so","unknown"],
    })},
  }]}}]})));
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method:"POST",body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"en",
      question:"Add soep, Soep, so, unknown to Practice",word:"soep",definition:""}),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({mode:"collectionAddition",collectionAddition:{
    selectedCollectionId:collectionId,rows:[
      {term:"soep",status:"found",candidates:[{entryId:soupId}]},
      {term:"Soep",status:"duplicate",candidates:[]},
      {term:"so",status:"missing",candidates:[]},
      {term:"unknown",status:"missing",candidates:[]},
    ],
  }});
  expect(recordLookup.mock.calls.flatMap(([,args])=>args.p_terms)).toEqual(["soep","so","unknown"]);
  expect(catalogRpc.mock.calls.map(([name])=>name)).toEqual(["read_personal_collection_catalog_v2"]);
});

it("fills an incomplete Dutch A2 estimate with a checked reserve", async () => {
  catalogRpc.mockClear().mockReturnValue({abortSignal:async()=>({data:{
    revision:1, nextCursor:null, collections:[],
  },error:null})});
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({choices:[{message:{tool_calls:[{
      id:"append",function:{name:"prepare_collection_addition",arguments:JSON.stringify({
        terms:["onbekend"],a2Count:1,
      })},
    }]}}]}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify({
      terms:["onbekend","soep"],
    })}}]})));
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method:"POST",body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"en",
      question:"Pick one Dutch A2 word and add it to my collection",word:"soep",definition:""}),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({mode:"collectionAddition",collectionAddition:{
    estimatedA2:1,rows:[{term:"soep",status:"found",candidates:[{entryId:soupId}]}],
  }});
  expect(recordLookup.mock.calls.flatMap(([,args])=>args.p_terms)).toEqual(["onbekend","soep"]);
});

it.each([10, 3])("selects only available distinct dictionary entries when guesses miss (available: %s)", async count => {
  catalogRpc.mockReturnValue({abortSignal:async()=>({data:{revision:1,nextCursor:null,collections:[]},error:null})});
  const words = ["afspraak","boodschap","buurt","sleutel","winkel","betalen","reizen","begrijpen","vergeten","beginnen"].slice(0,count);
  recordLookup.mockImplementation((name, args) => name === "assistant_collection_terms_v1" ? {data:batchRows(args.p_terms)} : ({data:{groups:[{items:args.p_group === "alphabetical" ? words.map((word, i) => ({
    entry:{id:`id-${i}`,headword:word,summaryDefinition:`Betekenis ${i}`},dictionary:{id:"demo",name:"Demo"},
  })) : []}]}}));
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({choices:[{message:{tool_calls:[{id:"append",function:{name:"prepare_collection_addition",arguments:JSON.stringify({terms:["unknown"],a2Count:10})}}]}}]}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify({terms:["absent"]})}}]}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify({terms:[...words, words[0], "invented"]})}}]})));
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {method:"POST",body:JSON.stringify({
    surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"en",question:"Pick 10 Dutch A2 words for my collection",word:"",definition:""})}));
  expect(response.status).toBe(200);
  for (const [,init] of vi.mocked(fetch).mock.calls.slice(1)) {
    const request = JSON.parse(String(init?.body));
    expect(request.response_format.json_schema).toMatchObject({name:"a2_terms",strict:true});
    expect(request.messages).toHaveLength(2);
  }
  const rows = (await response.json()).collectionAddition.rows;
  expect(rows.filter((row: {status:string}) => row.status === "found").map((row: {term:string}) => row.term)).toEqual(words);
  expect(rows.filter((row: {status:string}) => row.status !== "found")).toHaveLength(count === 10 ? 0 : 1);
  expect(rows.filter((row: {status:string}) => row.status === "found").every((row: {candidates:unknown[]}) => row.candidates.length === 1)).toBe(true);
  recordLookup.mockReset();
});

it.each([false,true])("grounds an example follow-up in the open draft (repeated first proposal: %s)", async repeated => {
  const definition = "Een ondiepe plek in zee.";
  const previous = "Het schip liep vast op een zandbank.";
  const example = "Bij eb zie je de zandbank.";
  let calls = 0;
  const provider = vi.fn(async (_url: string, init:RequestInit) => {
    expect(JSON.parse(String(init.body)).tools).toBeUndefined();
    const sentence = ++calls === 1 && repeated ? previous : example;
    return Response.json({choices:[{message:{content:JSON.stringify({message:sentence,delegate:false,example:sentence})}}]});
  });
  vi.stubGlobal("fetch",provider);
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method:"POST",body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"ru",
      editingDraft:true,word:"zandbank",definition,question:"А если мне хочется другой пример?",
      article:{partOfSpeech:null,senses:[{definition,fields:[{kind:"example",text:previous}]}]}}),
  }));
  const {messages,tools} = JSON.parse(String(provider.mock.calls[0][1].body));
  expect(tools).toBeUndefined();
  expect(JSON.parse(messages.at(-2).content).openDraft).toMatchObject({
    word:"zandbank",definition,fields:[{kind:"example",text:previous}],
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({searched:false,sources:[],exampleDraft:example});
  expect(recordLookup).not.toHaveBeenCalled();
});

it("keeps a partial A2 preview retryable without requesting replacement words for an outage", async () => {
  catalogRpc.mockClear().mockReturnValue({abortSignal:async()=>({data:{revision:1,nextCursor:null,collections:[]},error:null})});
  recordLookup.mockImplementation(() => ({data:batchRows(["soep"])}));
  const provider = vi.fn(async () => Response.json({
    choices:[{message:{tool_calls:[{id:"batch",function:{name:"prepare_collection_addition",
      arguments:JSON.stringify({terms:["soep","other"],a2Count:2})}}]}}],
  }));
  vi.stubGlobal("fetch",provider);
  try {
    const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {method:"POST",
      body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"en",
        question:"Add two Dutch A2 words to my collection",word:"",definition:""})}));
    expect((await response.json()).collectionAddition.rows).toMatchObject([
      {term:"soep",status:"found"}, {term:"other",status:"unavailable"},
    ]);
    expect(provider).toHaveBeenCalledTimes(1);
  } finally { recordLookup.mockReset(); }
});

it.each([5, 10, 100])("preserves all %i input rows across a transient lookup failure and resubmission", async size => {
  const terms = ["soep", "SOEP", "soeplepel", ...Array.from({ length: size - 3 }, (_, i) => "onbekend" + i)];
  catalogRpc.mockClear().mockReturnValue({ abortSignal: async () => ({
    data: { revision: 1, nextCursor: null, collections: [] }, error: null,
  }) });
  let failLadleLookup = true;
  recordLookup.mockImplementation((_name, args) => {
    return {data:batchRows(args.p_terms).map(row => row.term === "soeplepel" && failLadleLookup ? {...row,candidates:null} : row)};
  });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    choices: [{ message: { tool_calls: [{ id: "batch", function: {
      name: "prepare_collection_addition", arguments: JSON.stringify({ terms }),
    } }] } }],
  })));
  async function submit() {
    const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
      method: "POST", body: JSON.stringify({ surface: "global", intent: "global-request", languageCode: "nl",
        interfaceLanguage: "en", question: "Add these words to my collection: " + terms.join(", "),
        word: "", definition: "" }),
    }));
    expect(response.status).toBe(200);
    return (await response.json()).collectionAddition.rows;
  }
  try {
    for (const failed of [true, false]) {
      failLadleLookup = failed;
      const rows = await submit();
      expect(rows).toHaveLength(size);
      expect(rows).toMatchObject(terms.map((term, i) => ({
        term, status: ["found", "duplicate", failed ? "unavailable" : "found"][i] ?? "missing",
      })));
    }
    expect(catalogRpc.mock.calls.map(([name]) => name)).toEqual(Array(2).fill("read_personal_collection_catalog_v2"));
    expect(recordLookup).toHaveBeenCalledTimes(2 * Math.ceil((size-1)/20));
  } finally {
    recordLookup.mockReset();
  }
});

it("continues an explicit dictionary search while a personal draft is open", async () => {
  const provider = vi.fn()
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"delegate":true}'}}]}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{tool_calls:[{
      id:"search",function:{name:"search_library",arguments:'{"query":"soeplepel"}'},
    }]}}]}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify({
      message:"Found.", matches:["ladle"], suggestions:[],
    })}}]}));
  vi.stubGlobal("fetch",provider);
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method:"POST",body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"en",
      editingDraft:true,word:"soep",definition:"vloeibaar gerecht",question:"Look up soeplepel in my dictionary."}),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({searched:true,sources:[{entryId:"ladle"}]});
  expect(recordLookup).toHaveBeenCalledTimes(1);
});

it.each(["matches", "no matches", "unnamed", "unavailable", "disabled", "invalid"])(
  "looks up saved trainings for editing without writing settings (%s)",
  async scenario => {
    catalogRpc.mockReset();
    const draft = { scenarioId:"understanding", modes:["word-to-definition"], cardFilter:"both",
      listValue:"curated:list-attribution", newReviewRatio:2, dateWindow:"all", sourceValue:"all" };
    const trainings = [
      { id:"longer", name:"Bank practice extra", languageCode:"nl", draft:{...draft, sessionSize:5} },
      { id:"first", name:"Bank practice", languageCode:"nl", draft:{...draft, sessionSize:10} },
      { id:"second", name:"Bank practice", languageCode:"nl", draft:{...draft, sessionSize:20} },
      { id:"other", name:"Verbs", languageCode:"en", draft:{...draft, sessionSize:30} },
    ];
    catalogRpc.mockResolvedValue({
      data: { starterStatus:"not_applicable", revision:5, document:{schemaVersion:1, mainTrainingId:"first", trainings} },
      error: scenario === "unavailable" ? {} : null,
    });
    const args = scenario === "unnamed" ? { action:"edit" }
      : { action:"edit", query:scenario === "no matches" ? "Fishing" : scenario === "invalid" ? "a".repeat(161) : "bank PRACTICE" };
    vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
      const tool = JSON.parse(init.body).tools.find((item: { function: { name: string } }) =>
        item.function.name === "route_training_request");
      expect(tool.function.parameters.properties.action.enum).toContain("edit");
      return Response.json({ choices: [{ message: { tool_calls: [
        { id:"edit", function:{ name:"route_training_request", arguments:JSON.stringify(args) } },
      ] } }] });
    }));
    const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
      method:"POST", body:JSON.stringify({ surface:"global", intent:"global-request", languageCode:"nl", interfaceLanguage:"en",
        question:"Can you edit my Bank practice training?", word:"bank", definition:"seat",
        canPrepareTraining:scenario !== "disabled", userId:"not-the-signed-in-user" }),
    }));
    expect(recordLookup).not.toHaveBeenCalled();
    const reply = await response.json();
    if (scenario === "disabled" || scenario === "invalid") {
      expect(catalogRpc).not.toHaveBeenCalled();
      expect(response.status).toBe(scenario === "disabled" ? 200 : 502);
      expect(reply).toMatchObject(scenario === "disabled" ? { outOfScope:true } : { error:"invalid_tool_call" });
      return;
    }
    expect(catalogRpc.mock.calls).toEqual([["read_account_starter_snapshot_v1"]]);
    if (scenario === "unavailable") {
      expect(response.status).toBe(503);
      return;
    }
    const expected = scenario === "matches" ? [trainings[1], trainings[2], trainings[0]]
      : scenario === "unnamed" ? trainings : [];
    expect(response.status).toBe(200);
    expect(reply).toMatchObject({ mode:"trainingSearch", trainings:expected.map(({id,name,languageCode,draft}) =>
      ({id,name,languageCode,sessionSize:draft.sessionSize})) });
    expect(reply.trainings.every((training: Record<string, unknown>) => !("draft" in training))).toBe(true);
  },
);

it.each(["search", "training"])("delegates a new %s task when a complete card is visible", async task => {
  const calls = vi.fn(async (_url, init) => {
    const input = JSON.parse(init.body);
    let answer;
    if (input.response_format.json_schema?.name === "selected_meaning_reply") {
      expect(input.tools).toBeUndefined();
      answer = {content:JSON.stringify({action:"delegate",message:"",example:null,noteText:null})};
    } else if (task === "training") {
      answer = {content:JSON.stringify({task:"manageTraining"})};
    } else if (!input.messages.some((item:{role:string}) => item.role === "tool")) {
      answer = {tool_calls:[{id:"find",function:{name:"search_library",arguments:JSON.stringify({query:"soep",group:"headwords"})}}]};
    } else {
      answer = {content:JSON.stringify({message:"Soup",matches:["soup"]})};
    }
    return Response.json({choices:[{message:answer}]});
  });
  vi.stubGlobal("fetch", calls);
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method:"POST",body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"en",
      question:task === "training" ? "Add this word to my training" : "Find soep in the dictionary",
      word:"bank",definition:"een zitmeubel",screenContext:{entryId:"seat",cardSide:"front",examples:[],editable:false}}),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject(task === "training" ? {outOfScope:true} : {searched:true});
  expect(calls).toHaveBeenCalledTimes(task === "training" ? 2 : 3);
});

it("replaces a repeated selected-card example before offering it to the learner", async () => {
  const previous = "We zitten op de bank.";
  const fresh = "Mijn jas ligt op de bank.";
  const answer = (example: string) => Response.json({choices:[{message:{content:JSON.stringify({
    action:"example", message:"Вот пример.", example, noteText:null,
  })}}]});
  const provider = vi.fn().mockResolvedValueOnce(answer(previous)).mockResolvedValueOnce(answer(fresh));
  vi.stubGlobal("fetch", provider);
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method:"POST",body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"ru",
      question:"Другой пример?",word:"bank",definition:"een zitmeubel",screenContext:{
        entryId:"seat",cardSide:"front",examples:[previous],editable:true,exercise:{prompt:"bank",answer:"een zitmeubel"},
      }}),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({exampleDraft:fresh,searched:false,sources:[]});
  expect(provider).toHaveBeenCalledTimes(2);
  expect(recordLookup).not.toHaveBeenCalled();
});

it.each([
  ["Bank practice training", ["first", "second"]],
  ["тренировку «Bank practice»", ["first", "second"]],
  ["тренування «Bank practice»", ["first", "second"]],
  ["training Bank practice", ["first", "second"]],
  ["Strength training", ["literal"]],
  ["Fishing training", []],
])("preserves literal training matches before trimming a generic noun in %s", async (query, expected) => {
  const draft = {scenarioId:"understanding", modes:["word-to-definition"], cardFilter:"both",
    listValue:"curated:list-attribution", newReviewRatio:2, dateWindow:"all", sourceValue:"all", sessionSize:10};
  const trainings = [["first","Bank practice"],["second","Bank practice"],["literal","Strength training"],["partial","Strength"]]
    .map(([id,name]) => ({id,name,languageCode:"nl",draft}));
  catalogRpc.mockResolvedValue({data:{starterStatus:"not_applicable",revision:1,document:{schemaVersion:1,mainTrainingId:"first",trainings}},error:null});
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({choices:[{message:{tool_calls:[{id:"find",function:{
    name:"route_training_request", arguments:JSON.stringify({action:"edit",query}),
  }}]}}]})));
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method:"POST",body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"en",
      question:"Edit my training",word:"",definition:"",canPrepareTraining:true}),
  }));
  expect(response.status).toBe(200);
  expect((await response.json()).trainings.map((item:{id:string}) => item.id)).toEqual(expected);
});

it.each([true, false])("describes a proposed personal note as a draft even if the provider claims a save (detailed context: %s)", async detailed => {
  const noteText = "Here bank means a sofa.";
  const content = detailed ? {action:"note", noteText, example:null, message:"Saved your note."}
    : {noteDraft:noteText, matches:[], message:"Saved your note."};
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({choices:[{message:{content:JSON.stringify(content)}}]})));
  const response = await POST(new NextRequest("http://localhost/api/library/card-assistant", {
    method:"POST",body:JSON.stringify({surface:"global",intent:"global-request",languageCode:"nl",interfaceLanguage:"en",
      word:"bank",definition:"een zitmeubel",question:"Could you add a personal note about the meaning?",
      screenContext:{entryId:"seat",...(detailed ? {editable:false,cardSide:"front",examples:[]} : {})}}),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({noteDraft:noteText,message:"Your draft"});
  expect(recordLookup).not.toHaveBeenCalled();
});

const allMeaningSearch = (question: string, interfaceLanguage = "en", languageCode = "nl") => POST(new NextRequest("http://localhost/api/library/card-assistant", {
  method:"POST", body:JSON.stringify({surface:"global",intent:"global-request",word:"",definition:"",languageCode,interfaceLanguage,question,
    libraryScope:{dictionaryIds:["68100000-0000-4000-8000-000000000001"]}}),
}));

it.each([
  ["Search the Dutch dictionaries for all meanings of the word bank.", "en"],
  ["Найди все значения слова «bank».", "ru"],
  ["Покажи всі значення слова bank.", "uk"],
  ["Toon alle betekenissen van het woord bank.", "nl"],
])("returns every exact entry on the scoped page for %s", async (question, locale) => {
  const provider = vi.fn();
  vi.stubGlobal("fetch", provider);
  const items = ["bank","bank","bank","bank","bank","bank"].map((headword,i)=>({
    entry:{id:"bank-"+i,headword,summaryDefinition:i%2 ? "meubel" : "financiële instelling"},
    dictionary:{id:"dict-"+Math.floor(i/2),name:"Test"},
  }));
  recordLookup.mockReturnValueOnce({data:{groups:[{items,page:{hasMore:true}}]}});
  const result = await allMeaningSearch(question,locale);
  const answer = await result.json();
  expect(result.status).toBe(200);
  expect(answer.sources.map((hit:{entryId:string})=>hit.entryId)).toEqual(items.map(hit=>hit.entry.id));
  expect(answer.message).toMatch(/6/);
  expect(answer.message).toMatch(/library|библиотеке|бібліотеці|bibliotheek/iu);
  expect(recordLookup).toHaveBeenCalledWith("search_library_category_v1",expect.objectContaining({
    p_query:"bank",p_group:"headwords",p_user_id:"test-user",p_language_code:"nl",p_limit:6,
    p_dictionary_ids:["68100000-0000-4000-8000-000000000001"],
  }));
  expect(provider).not.toHaveBeenCalled();
});

it("excludes prefix and duplicate hits from an exact entry list", async () => {
  const items=["bankkaart","bank","bank","banken"].map((headword,i)=>({
    entry:{id:i===2?"1":String(i),headword,summaryDefinition:"definition"},dictionary:{id:"dict",name:"Test"},
  }));
  recordLookup.mockReturnValueOnce({data:{groups:[{items,page:{hasMore:false}}]}});
  const answer=await (await allMeaningSearch("Show all meanings of bank")).json();
  expect(answer.sources.map((hit:{entryId:string})=>hit.entryId)).toEqual(["1"]);
  expect(answer.message).not.toContain("More search results");
});

it.each([
  "Найди все значения слова bank, связанные только с мебелью.",
  "Search for the word bank in the text of dictionary definitions.",
])("preserves semantic routing for %s", async question => {
  const tool="search_library", args={query:"bank",group:"definitions"};
  const provider=vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{tool_calls:[{id:"lookup",function:{name:tool,arguments:JSON.stringify(args)}}]}}]}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify({message:"Filtered.",matches:["soup"]})}}]}));
  vi.stubGlobal("fetch",provider);
  const result=await allMeaningSearch(question);
  expect(result.status).toBe(200);
  expect(provider).toHaveBeenCalled();
  expect(recordLookup).toHaveBeenCalledWith("search_library_category_v1",expect.objectContaining({p_group:"definitions"}));
  expect((await result.json()).sources.map((hit:{entryId:string})=>hit.entryId)).toEqual(["soup"]);
});


it("explains the language mismatch before searching a French library for Dutch dictionaries", async () => {
  const result=await allMeaningSearch("Search the Dutch dictionaries for all meanings of the word bank.","en","fr");
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({searched:false,sources:[],message:expect.stringMatching(/switch.*Dutch/iu)});
  expect(recordLookup).not.toHaveBeenCalled();
});

const appActionRequest = (question: string, screenContext?: Record<string,unknown>, interfaceLanguage = "en") => POST(new NextRequest("http://localhost/api/library/card-assistant", {
  method:"POST",body:JSON.stringify({surface:"global",intent:"global-request",word:"bank",definition:"een zitmeubel",languageCode:"nl",
    interfaceLanguage,question,screenContext,history:[{role:"user",text:"A previous message contains private details."}]}),
}));
const exclusionScreen = {entryId:"seat",cardSide:"front",examples:["Ik zit op de bank."],cardTypeId:"definition-to-word",canOpenExclusion:true};

it.each([
  ["Где исключить это слово из повторения?", "ru"],
  ["How can I exclude this meaning from review?", "en"],
  ["Де виключити це слово з повторення?", "uk"],
  ["Hoe kan ik dit woord uitsluiten van herhaling?", "nl"],
])("opens exclusion only when the selected meaning offers the action (%s)", async (question,language) => {
  const provider=vi.fn();
  vi.stubGlobal("fetch",provider);
  const ready=await appActionRequest(question,exclusionScreen,language);
  expect(await ready.json()).toMatchObject({appAction:"exclude_meaning",searched:false,suggestions:[]});
  for (const screen of [undefined, {...exclusionScreen,canOpenExclusion:false},{canOpenExclusion:true}]) {
    const reply=await (await appActionRequest(question,screen,language)).json();
    expect(reply.appAction).toBeUndefined();
    expect(reply.message.length).toBeGreaterThan(30);
  }
  expect(provider).not.toHaveBeenCalled();
  expect(recordLookup).not.toHaveBeenCalled();
});

it.each([
  ["я хочу отправить отзыв", "ru", ""],
  ["Хочу сообщить об ошибке: пример не отображается. Покажи, кому отправишь сообщение, и дождись моего подтверждения.", "ru", "пример не отображается"],
  ["Открой форму обратной связи: Поиск зависает.", "ru", "Поиск зависает."],
  ["I want to report a problem. The sound keeps stopping.", "en", "The sound keeps stopping."],
  ["Хочу надіслати відгук: Зник звук.", "uk", "Зник звук."],
  ["Ik wil feedback geven — Het geluid stopt.", "nl", "Het geluid stopt."],
])("prepares feedback from the current message without attaching earlier messages (%s)", async (question,lang,feedbackDraft) => {
  const provider=vi.fn();
  vi.stubGlobal("fetch",provider);
  const reply=await (await appActionRequest(question,exclusionScreen,lang)).json();
  expect(reply).toMatchObject({appAction:"open_feedback",feedbackDraft,searched:false});
  expect(JSON.stringify(reply)).not.toContain("private details");
  expect(provider).not.toHaveBeenCalled();
  expect(recordLookup).not.toHaveBeenCalled();
});

it.each([
  ["Letters overlap in the example.", "Letters overlap in the example."],
  ["A previous message contains private details.", ""],
  ["An invented diagnostic.", ""],
])("validates the feedback excerpt after delegation from an open card (%s)", async (proposal,expected) => {
  const provider=vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify({action:"delegate",message:"",example:null,noteText:null})}}]}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{tool_calls:[{id:"feedback",function:{name:"explain_app_action",
      arguments:JSON.stringify({topic:"open_feedback",feedbackDraft:proposal})}}]}}]}));
  vi.stubGlobal("fetch",provider);
  const reply=await (await appActionRequest("Could you pull up somewhere to leave a report? Letters overlap in the example.",exclusionScreen)).json();
  expect(reply).toMatchObject({appAction:"open_feedback",feedbackDraft:expected});
  expect(provider).toHaveBeenCalledTimes(2);
  expect(recordLookup).not.toHaveBeenCalled();
});

it("keeps a vocabulary question about giving feedback on the current meaning", async () => {
  const provider=vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify({
    action:"explain",message:"Het gaat om een reactie.",example:null,noteText:null,
  })}}]}));
  vi.stubGlobal("fetch",provider);
  const reply=await (await appActionRequest('What does “I want to send feedback” mean in this example?',exclusionScreen)).json();
  expect(reply).toMatchObject({offerNote:true,searched:false});
  expect(reply.appAction).toBeUndefined();
  expect(provider).toHaveBeenCalledTimes(1);
});
