import React from "react";
import {render, screen} from "@testing-library/react";
import {expect, test, vi} from "vitest";
import {ArticleLexicalDetails} from "@/components/practice/article/ArticleLexicalDetails";
import {FormValues} from "@/components/practice/article/FormGloss";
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
  const view=(language:string,second:string)=>{
    const variants=[variant("банки"),variant(second)];
    return <FormValues language={language} slot="plural" values={["banken"]} variants={variants}
      senses={variants.map((v,i)=>({ordinal:i+2,variants:[v]}))}/>;
  };
  const {rerender}=render(view("ru","скамьи"));
  expect(screen.getByText("2. банки · 3. скамьи")).toBeVisible();
  rerender(view("ru","банки"));
  expect(screen.getByText("банки")).toBeVisible();
  rerender(view("en","скамьи"));
  expect(screen.queryByText(/банки/)).toBeNull();
  rerender(view("ru",""));
  expect(screen.queryByText(/банки/)).toBeNull();
});
