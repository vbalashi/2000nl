import React from "react";
import {fireEvent, render, screen} from "@testing-library/react";
import {expect, test, vi} from "vitest";
import {ArticleLexicalDetails} from "@/components/practice/article/ArticleLexicalDetails";
import {LibraryWordForms} from "@/components/practice/article/LibraryWordForms";
import {gateFinanceEntry} from "@/lib/platform/fixtures/senseCardV1GateFixture";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/platform/platformV2LibraryClient", () => ({ fetchPlatformV2LibraryGroups: read }));

test("typed and unlinked relations use the meaning overlay without target reads", () => {
  const view = (visible:boolean, language:string) =>
    <ArticleLexicalDetails contentLanguage="nl" interfaceLanguage="en" headword="licht"
      translationLanguage={language} translationVisible={visible} wordDetails={{
        entryId:gateFinanceEntry.entryId, lexicalRelations:[], forms:[], usageNotes:[],
        grammarNotes:[], pronunciationNotes:[], references:[], labels:[],
        lexical:{referenceOnly:false,variants:[],relations:[
          {kind:"synonym",text:"helder",targetEntryId:"one",targetHeadwordGroupId:"g",
            gloss:{targetLanguageCode:"ru",text:"яркий"}},
          {kind:"antonym",text:"donker",gloss:{targetLanguageCode:"ru",text:"тёмный"}},
        ]},
      }}/>;
  const {rerender}=render(view(true,"ru"));
  expect(screen.getByText("яркий")).toBeVisible();
  expect(screen.getByText("тёмный")).toBeVisible();
  expect(read).not.toHaveBeenCalled();
  rerender(view(false,"ru"));
  expect(screen.getByText("яркий").closest('[aria-hidden="true"]')).toBeTruthy();
  rerender(view(false,"en"));
  expect(screen.queryByText("тёмный")).toBeNull();
});

test("shared spelling uses actual sense numbers and never leaks a partial or wrong-language gloss", () => {
  const variant = (text:string) => ({condition:"unit", label:"", forms:{plural:["banken"]},
    excludedExercises:[],gloss:{targetLanguageCode:"ru",forms:{plural:[text]}}});
  function View({language,second}:{language:string;second:string}) {
    const [senseId, change] = React.useState<string | null>(null);
    const variants=[variant("банки"),variant(second)];
    return <LibraryWordForms translationLanguage={language} scope={{forms:{plural:["banken"]}}}
      interfaceLanguage="en" contentLanguage="nl" headword="bank" open part="body"
      id="forms" onToggle={()=>{}} senseId={senseId} onSenseChange={change}
      senses={variants.map((v,i)=>({id:String(i),label:["банк","скамья"][i],ordinal:i+2,variants:[v]}))}/>;
  }
  const {rerender}=render(<View language="ru" second="скамьи"/>);
  expect(screen.getByText("банки")).toBeVisible();
  expect(screen.queryByText("скамьи")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:/3.*скамья/}));
  expect(screen.getByText("скамьи")).toBeVisible();
  expect(screen.queryByText("банки")).toBeNull();
  rerender(<View language="ru" second="банки"/>);
  expect(screen.queryByRole("group")).toBeNull();
  rerender(<View language="en" second="скамьи"/>);
  expect(screen.queryByText(/банки|скамьи/)).toBeNull();
  rerender(<View language="ru" second=""/>);
  expect(screen.queryByText(/банки/)).toBeNull();
});

test("three translations stay inside the table and support keyboard selection", () => {
  const values = ["one", "two", "three"];
  function View({part}:{part:"summary"|"body"}) {
    const [senseId, change] = React.useState<string | null>(null);
    const forms = {plural:["items"]};
    return <LibraryWordForms scope={{forms}} interfaceLanguage="en" contentLanguage="nl"
      translationLanguage="en" headword="item" part={part} open id="example"
      senseId={senseId} onSenseChange={change} onToggle={()=>{}}
      senses={values.map((text,i)=>({id:text,label:text,ordinal:i+1,variants:[{
        forms,condition:"unit",label:"",excludedExercises:[],
        gloss:{targetLanguageCode:"en",forms:{plural:[text+" items"]}}
      }]}))}/>;
  }
  const {rerender}=render(<View part="summary"/>);
  expect(screen.queryByRole("group")).toBeNull();
  rerender(<View part="body"/>);
  const buttons=screen.getAllByRole("button");
  expect(buttons).toHaveLength(3);
  fireEvent.keyDown(buttons[0],{key:"End"});
  expect(buttons[2]).toHaveFocus();
  expect(buttons[2]).toHaveAttribute("aria-pressed","true");
  expect(screen.getByText("three items")).toBeVisible();
  fireEvent.keyDown(buttons[2],{key:"ArrowRight"});
  expect(buttons[0]).toHaveFocus();
  expect(screen.getByText("one items")).toBeVisible();
});

test("keeps the original contrast and shows its explanation only in the selected translation language", () => {
  read.mockClear();
  const view = (visible: boolean, language: string) =>
    <ArticleLexicalDetails contentLanguage="en" interfaceLanguage="ru" headword="right"
      translationLanguage={language} translationVisible={visible} wordDetails={{
        entryId: "source", lexicalRelations: [], forms: [], usageNotes: [],
        grammarNotes: [], pronunciationNotes: [], references: [], labels: [],
        lexical: { referenceOnly: false, variants: [], relations: [
          { kind: "compare", text: "right", targetEntryId: "direction", targetHeadwordGroupId: "other",
            note: "The path turns right.", gloss: { targetLanguageCode: "ru", text: "направо", note: "Здесь речь о направлении." } },
          { kind: "phrase", text: "right away" }, { kind: "usage", text: "just right" },
          { kind: "near", text: "correct" }, { kind: "opposite", text: "wrong" },
        ] },
      }}/>;
  const { rerender } = render(view(true, "ru"));
  expect(screen.getByRole("heading", { name: "Сравнить значения" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Употребление" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Выражения" })).toBeVisible();
  expect(screen.getByText("correct").closest("[data-relation]")).toHaveAttribute("data-relation", "other");
  expect(screen.getByText("wrong").closest("[data-relation]")).toHaveAttribute("data-relation", "other");
  expect(screen.getByText("направо")).toBeVisible();
  expect(screen.getByText("Здесь речь о направлении.")).toBeVisible();
  expect(read).not.toHaveBeenCalled();
  rerender(view(false, "ru"));
  expect(screen.getByText("Здесь речь о направлении.").closest('[aria-hidden="true"]')).toBeTruthy();
  rerender(view(false, "de"));
  expect(screen.queryByText("Здесь речь о направлении.")).toBeNull();
  expect(screen.getByText("The path turns right.")).toBeVisible();
});
