import React from "react";
import {LibrarySenseCardGroup} from "@/components/training/library-v2/LibrarySenseCardGroup";
import {buildLibrarySenseCardGroupModel} from "@/components/training/library-v2/librarySenseCardModel";
import {multiSenseBankGroup} from "./platformV2LibraryFixture";
import {fireEvent, render, screen} from "@testing-library/react";
import {expect, test} from "vitest";
import type {PlatformLexicalVariantV2 as Variant, PlatformWordDetailsV2} from "../../../packages/shared/types/platformV2";
import {parseLexicalDetails} from "@/lib/platform/platformV2LexicalDetails";
import {sharedLibraryForms, localVariants} from "@/components/practice/article/libraryFormScope";
import {LibraryWordForms} from "@/components/practice/article/LibraryWordForms";
import {ReviewedForms} from "@/components/practice/article/ReviewedForms";
import {buildMorphologyPracticePrompts} from "@/lib/training/morphologyPractice";

function source(usage="usage", value="sample") {
  return parseLexicalDetails({reference_only:false, variants:[{
    condition:"unit", label:"", forms:{forms:["sample"]}, excluded_exercises:[],
    form_display:{language:"ru", rows:[{form:value,label:"caption",usage,translation:"fallback"}],
      example:"original",example_translation:"translated"},
  }]}, "entry", "demo")!;
}
function details(usage?:string): PlatformWordDetailsV2 {
  return {entryId:"entry", forms:[], lexicalRelations:[], labels:[], grammarNotes:[],
    usageNotes:[], pronunciationNotes:[], references:[], lexical:source(usage)};
}

test("shares reviewed rows only across a complete matching set and never creates practice",()=>{
  const entry=details();
  const variants=entry.lexical!.variants;
  expect(source("usage","stale").variants[0].formDisplay).toBeUndefined();
  expect(sharedLibraryForms([entry],"demo",2)).toBeUndefined();
  expect(sharedLibraryForms([entry,details("another")],"demo",2)).toBeUndefined();
  const shared=sharedLibraryForms([entry,details()],"demo",2);
  expect(shared?.display?.rows[0].label).toBe("caption");
  expect(localVariants(variants,shared)[0].formDisplay).toBeUndefined();
  expect(variants[0].forms.forms).toEqual(["sample"]);
  expect(buildMorphologyPracticePrompts({entryId:"entry",lexical:entry.lexical!,headword:"demo",meaning:"definition"})).toHaveLength(0);
});

test("captions do not enable translations and a sense overlay takes precedence",()=>{
  const v=source().variants[0];
  const view=(variants:Variant[],language?:string)=><ReviewedForms display={v.formDisplay!}
    variants={variants} interfaceLanguage="ru" translationLanguage={language} contentLanguage="nl"/>;
  const {rerender}=render(view([v]));
  expect(screen.getByText("caption")).toBeVisible();
  expect(screen.queryByText("fallback")).toBeNull();
  rerender(view([v],"en"));
  expect(screen.queryByText("translated")).toBeNull();
  rerender(view([v],"ru"));
  expect(screen.getByText("translated")).toBeVisible();
  expect(screen.getByText("fallback")).toBeVisible();
  rerender(view([{...v,gloss:{targetLanguageCode:"ru",forms:{forms:["overlay"]}}}],"ru"));
  expect(screen.getByText("overlay")).toBeVisible();
  expect(screen.queryByText("fallback")).toBeNull();
});

test("render sense-specific translations inside the expanded table only",()=>{
  const scope=sharedLibraryForms([details(),details()],"demo",2)!;
  function View({part,locale}:{part:"summary"|"body";locale:"ru"|"en"}) {
    const [id,change]=React.useState("a");
    return <LibraryWordForms scope={scope} interfaceLanguage={locale} translationLanguage="ru"
      contentLanguage="nl" part={part} open onToggle={()=>{}} headword="demo" id="toggle"
      senseId={id} onSenseChange={change} senses={["a","b"].map(key=>({
        id:key,ordinal:null,label:null,variants:[{...source().variants[0],gloss:{targetLanguageCode:"ru",forms:{forms:["meaning-"+key]}}}]
      }))}/>;
  }
  const {rerender}=render(<View part="summary" locale="ru"/>);
  expect(screen.queryByRole("group")).toBeNull();
  expect(screen.queryByText(/meaning-|fallback/)).toBeNull();
  rerender(<View part="body" locale="ru"/>);
  expect(screen.getByText("meaning-a")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"2"}));
  expect(screen.getByText("meaning-b")).toBeVisible();
  expect(screen.queryByText("meaning-a")).toBeNull();
  rerender(<View part="body" locale="en"/>);
  expect(screen.queryByText("caption")).toBeNull();
  expect(screen.getByText("meaning-b")).toBeVisible();
});

test("using a different form tab leaves the current meaning open",()=>{
  const model=buildLibrarySenseCardGroupModel(multiSenseBankGroup,"ru");
  model.meanings.forEach((meaning,i)=>{
    const word=details();
    word.lexical!.unitHeadword=model.plainHeadword ?? model.headword;
    word.lexical!.variants[0].gloss={targetLanguageCode:"ru",forms:{forms:["choice-"+i]}};
    meaning.wordDetails=word;
  });
  const selected=model.meanings[1].entryId;
  const {container}=render(<LibrarySenseCardGroup model={model} interfaceLanguage="ru"
    translationEnabled translationLanguage="ru" activeMeaningId={selected}
    contentLanguage="nl" onAction={()=>{}}/>);
  const expanded=()=>Array.from(container.querySelectorAll('[data-expanded="true"]')).map(e=>e.getAttribute("data-entry-id"));
  expect(expanded()).toEqual([selected]);
  fireEvent.click(screen.getByRole("button",{name:"Перевести"}));
  fireEvent.click(container.querySelector('[data-shared-forms="summary"] button')!);
  expect(screen.getByText("choice-1")).toBeVisible();
  fireEvent.click(container.querySelector('[data-shared-forms="body"] button')!);
  expect(screen.getByText("choice-0")).toBeVisible();
  expect(screen.queryByText("choice-1")).toBeNull();
  expect(expanded()).toEqual([selected]);
});
