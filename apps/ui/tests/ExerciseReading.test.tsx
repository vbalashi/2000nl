import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { ExerciseReading, exactCue } from "@/components/training/v2/ExerciseReading";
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
