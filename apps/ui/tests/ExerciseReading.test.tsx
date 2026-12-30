import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ExerciseReading, exactCue } from "@/components/training/v2/ExerciseReading";
import { projectPlatformLexicalDetails } from "@/lib/platform/platformV2LexicalDetails";
import { projectPlatformV2WordDetails } from "@/lib/platform/platformV2RichContent";
import { buildIdiomCardPresentation } from "@/lib/training/idiomCardPresentation";
import { resolveIdiomExerciseContent } from "@/lib/training/idiomExerciseContent";
import { singleSenseGroup, singleSenseEntry } from "./platformV2TrainingFixture";

afterEach(cleanup);
const definition = {...singleSenseEntry.contentNodes[0], text:"Iets niet zo letterlijk nemen."};
const example = {...singleSenseEntry.contentNodes[1], text:"Neem dat verhaal met een korreltje zout.", parentContentNodeId:null};
const entry = {...singleSenseEntry, contentNodes:[definition,example], illustration:{
  provider:"owned" as const, status:"accept" as const, src:"/card-scenes/sample.webp",
}};
const group = {...singleSenseGroup, header:{...singleSenseGroup.header,text:"met een korreltje zout nemen"},entries:[entry]};
const target = {entryId:entry.entryId,contentNodeId:definition.contentNodeId,sourceTextFingerprint:definition.sourceTextFingerprint,
  expressionSourcePath:"headword",explanationSourcePath:"raw.meanings[0].definition"};
const content = resolveIdiomExerciseContent(target,group)!;
const defaults = {language:"en" as const,busy:false,translationVisible:false};

const source = { id: entry.entryId, headword: "zout", management_kind: "source" };
function withSpelling(unit_headword?: unknown) {
  return { ...source, raw: { lexical_v1: { reference_only: false, unit_headword } } };
}

test("the optional unit spelling falls back to the source headword and ignores personal data", () => {
  for (const value of [undefined, null, "  ", ["wrong"]]) {
    expect(projectPlatformLexicalDetails(withSpelling(value))?.unitHeadword).toBe(source.headword);
  }
  const personal = { ...withSpelling(group.header.text), dictionary_kind: "user" };
  expect(projectPlatformLexicalDetails(personal)).toBeUndefined();
});

test.each(["direct", "reverse"] as const)("standalone %s displays the full expression inside a lemma group", direction => {
  const phrase = group.header.text;
  const row = withSpelling(`  ${phrase}  `);
  const wordDetails = projectPlatformV2WordDetails(row, [], projectPlatformLexicalDetails(row))!;
  const lemmaGroup = { ...group, header: { ...group.header, text: row.headword }, entries: [{ ...entry, wordDetails }] };
  expect(resolveIdiomExerciseContent({ ...target, expressionSourcePath: undefined }, lemmaGroup)).toBeNull();
  const resolved = resolveIdiomExerciseContent(target, lemmaGroup)!;
  expect(resolved.group.header.text).toBe(row.headword);
  const view = buildIdiomCardPresentation({ content: resolved, direction, interfaceLanguage: "en", translationTargetLanguageCode: null });
  const props = { ...defaults, ...view.standaloneIdiom, model: view.answer };
  const { rerender } = render(<ExerciseReading {...props} revealed={false}/>);
  expect(screen.getByText(direction === "direct" ? phrase : definition.text)).toBeVisible();
  expect(screen.queryByText(direction === "direct" ? definition.text : phrase)).toBeNull();
  rerender(<ExerciseReading {...props} revealed/>);
  expect(screen.getByText(phrase)).toBeVisible();
  expect(screen.queryByText(row.headword)).toBeNull();
});

test("a standalone idiom needs the server classification and its unique live definition", () => {
  expect(content.standalone).toBe(true);
  expect(resolveIdiomExerciseContent({...target,expressionSourcePath:undefined},group)).toBeNull();
  expect(resolveIdiomExerciseContent({...target,sourceTextFingerprint:"stale"},group)).toBeNull();
  expect(resolveIdiomExerciseContent(target,{...group,entries:[{...entry,contentNodes:[definition,definition]}]})).toBeNull();
});

test.each(["direct","reverse"] as const)("standalone %s shows only the question before reveal", direction => {
  const view = buildIdiomCardPresentation({content, direction, interfaceLanguage:"en", translationTargetLanguageCode:null});
  const props = {...defaults,...view.standaloneIdiom,model:view.answer};
  expect(view.hint).toBeUndefined();
  const question = direction === "direct" ? group.header.text : definition.text;
  const answer = direction === "direct" ? definition.text : group.header.text;
  const {container,rerender} = render(<ExerciseReading {...props} revealed={false}/>);
  expect(screen.getByText(question)).toBeVisible();
  expect(screen.queryByText(answer)).toBeNull();
  expect(screen.queryByText(example.text)).toBeNull();
  expect(container.querySelector("img")).toBeNull();
  rerender(<ExerciseReading {...props} revealed/>);
  expect(screen.getByText(answer)).toBeVisible();
  expect(screen.getByText(example.text)).toBeVisible();
  expect(container.querySelector("img")).toHaveAttribute("src",entry.illustration.src);
});

test.each(["direct","reverse","sentence"] as const)("%s keeps contextual art with a real, visible definition", mode => {
  const scene = {...entry.illustration, status:"context" as const};
  const view = buildIdiomCardPresentation({content, direction:mode === "reverse" ? "reverse" : "direct",
    interfaceLanguage:"en", translationTargetLanguageCode:null});
  const model = view.answer;
  const context = mode === "sentence" ? {text:"Her umbrella is blue.",sourceText:"Haar paraplu is blauw.",
    recallTarget:"umbrella",contentNodeId:"one",sourceTextFingerprint:"one"} : undefined;
  const props = {...defaults, model, scene, context, reverse:mode === "reverse"};
  const {container,rerender} = render(<ExerciseReading {...props} revealed={false}/>);
  const image = () => container.querySelector("img");
  expect(image()).toBeNull();
  rerender(<ExerciseReading {...props} revealed/>);
  expect(image()).toHaveAttribute("src",scene.src);
  const text = screen.getByText(definition.text);
  expect(text.closest('[aria-hidden="true"]')).toBeNull();
  if (context) expect(text.parentElement).toContainElement(image());
  for (const definitions of [[], model.definitions.map(node => ({...node,text:"  ",translation:"Only a translation"})), model.examples]) {
    rerender(<ExerciseReading {...props} model={{...model, definitions}} revealed/>);
    expect(image()).toBeNull();
  }
});

test("context highlights only unique literal targets and falls back when the phrase changes", () => {
  const model = {headword:"paraplu",definitions:[],examples:[],repeatCount:0};
  const context = {text:"Her umbrella is blue.",sourceText:"Haar paraplu is blauw.",recallTarget:"umbrella",contentNodeId:"one",sourceTextFingerprint:"one"};
  const props = {...defaults,model,context,targets:["umbrella"],revealed:false};
  const {container,rerender} = render(<ExerciseReading {...props}/>);
  expect(container.querySelector("mark")).toHaveTextContent("umbrella");
  expect(screen.queryByTestId("training-face-recall-target")).toBeNull();
  rerender(<ExerciseReading {...props} context={{...context,text:"Her brolly is blue."}}/>);
  expect(container.querySelector("mark")).toBeNull();
  expect(screen.getByTestId("training-face-recall-target")).toHaveTextContent("umbrella");
  for (const text of ["umbrella umbrella","umbrellas","umbrella-like","umbrella’s"]) expect(exactCue(text,"umbrella")).toBeUndefined();
  expect(exactCue("На этот раз вежливо.","вежливо")?.[1]).toBe("вежливо");
});

test("Dutch recall puts a separate target first, then the sentence, then the definition pair", () => {
  const model = {headword:"vragen", partOfSpeech:"verb", definitions:[{...definition, children:[], translation:"To ask."}], examples:[], repeatCount:0};
  const context = {text:"She asked a question.",sourceText:"Ze stelde een vraag.",recallTarget:"ask",contentNodeId:"one",sourceTextFingerprint:"one"};
  const props = {...defaults,model,context,contentLanguage:"nl",translationVisible:true,targets:["ask"]};
  const {rerender} = render(<ExerciseReading {...props} revealed={false}/>);
  expect(screen.getByText("Recall in Dutch")).toBeVisible();
  expect(screen.getByText("ask").compareDocumentPosition(screen.getByText(context.text)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByText("vragen")).toBeNull();
  expect(screen.queryByText("To ask.")).toBeNull();
  rerender(<ExerciseReading {...props} revealed/>);
  const title = screen.getByRole("heading",{name:"Definition"});
  expect(title.parentElement).toHaveTextContent(definition.text);
  expect(title.parentElement).toHaveTextContent("To ask.");
  expect(title.parentElement).not.toHaveTextContent(context.sourceText);
  rerender(<ExerciseReading {...props} contentLanguage="de" revealed={false}/>);
  expect(screen.queryByText("Recall in Dutch")).toBeNull();
});

test.each(["direct","reverse","context"] as const)("%s exposes the full article only on the answer and pairs translated lines", mode => {
  const view = buildIdiomCardPresentation({content, direction:mode === "reverse" ? "reverse" : "direct", interfaceLanguage:"en", translationTargetLanguageCode:null});
  const onDetails = vi.fn();
  const model = {...view.answer, entryTranslation:"Take with a grain of salt",
    definitions:view.answer.definitions.map(node => ({...node,translation:"Take something less literally."})),
    examples:view.answer.examples.map(node => ({...node,translation:"Take that story with a grain of salt."}))};
  const context = mode === "context" ? {text:"Her umbrella is blue.",sourceText:"Haar paraplu is blauw.",recallTarget:"umbrella",contentNodeId:"one",sourceTextFingerprint:"one"} : undefined;
  const props = {...defaults,model,onDetails,context,reverse:mode === "reverse",translationLanguage:"en"};
  const {rerender} = render(<ExerciseReading {...props} revealed={false}/>);
  const article = () => screen.queryByRole("button",{name:"Full article"});
  expect(article()).toBeNull();
  rerender(<ExerciseReading {...props} revealed/>);
  expect(screen.getByText("Take something less literally.").closest("[aria-hidden]")).toHaveAttribute("aria-hidden","true");
  fireEvent.click(article()!);
  expect(onDetails).toHaveBeenCalledOnce();
  rerender(<ExerciseReading {...props} revealed translationVisible busy/>);
  expect(article()).toBeDisabled();
  expect(screen.getByText("Take something less literally.").closest("[aria-hidden]")).toHaveAttribute("aria-hidden","false");
  if (!context) {
    const first = mode === "reverse" ? "Take something less literally." : model.entryTranslation;
    expect(screen.getByText(first).compareDocumentPosition(screen.getByRole("heading",{level:3,name:mode === "reverse" ? "Idiom" : "Definition"})) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  rerender(<ExerciseReading {...props} revealed onDetails={undefined}/>);
  expect(article()).toBeNull();
});

test.each(["direct", "reverse"] as const)("standalone %s pairs the literal with the current language only after reveal", direction => {
  const translated = { ...content, entry: { ...entry,
    translationSourceFingerprint: "normalized-source",
    translation: { ...singleSenseEntry.translation!, entryId: entry.entryId,
      sourceContentFingerprint: "normalized-source", targetLanguageCode: "ru",
      isFresh: true, status: "ready" as const, text: "Отнестись скептически",
      baseText: "не тот перевод", literalText: "с крупинкой соли" },
  }};
  const presentation = (language: string) => buildIdiomCardPresentation({
    content: translated, direction, interfaceLanguage: "en", translationTargetLanguageCode: language,
  });
  const view = presentation("ru");
  const props = { ...defaults, ...view.standaloneIdiom, model: view.answer,
    translationVisible: true, translationLanguage: "ru" };
  const {container, rerender} = render(<ExerciseReading {...props} revealed={false}/>);
  expect(container.querySelector("[data-literal-translation]")).toBeNull();
  rerender(<ExerciseReading {...props} revealed/>);
  expect(screen.getByText(/Отнестись скептически/)).toHaveTextContent("(буквально: с крупинкой соли)");
  expect(screen.queryByText(/не тот перевод/)).toBeNull();
  expect(presentation("en").answer.entryLiteralTranslation).toBeUndefined();
  translated.entry.translationSourceFingerprint = "changed";
  expect(presentation("ru").answer.entryLiteralTranslation).toBeUndefined();
});
