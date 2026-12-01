/** @vitest-environment jsdom */
import React from "react";
import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {AssistantDictionaryMatches} from "@/components/training/wordlist/AssistantDictionaryMatches";

vi.mock("@/lib/platform/platformV2Http",()=>({authenticatedJsonHeaders:vi.fn(async()=>({"content-type":"application/json"}))}));
const matches=["one","two"].map((id,i)=>({id,name:"Shared title",languageCode:"nl",entryCount:i+1}));
afterEach(()=>{vi.unstubAllGlobals();});

it("opens only the exact selected dictionary after the account recheck",async()=>{
  const fetcher=vi.fn().mockResolvedValue(Response.json({id:"two",languageCode:"nl"}));
  vi.stubGlobal("fetch",fetcher);
  const open=vi.fn();
  render(<AssistantDictionaryMatches active userId="owner" matches={matches} locale="en" onOpen={open}/>);
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole("button")[1]);
  await waitFor(()=>expect(open).toHaveBeenCalledWith(matches[1]));
  expect(fetcher.mock.calls[0][0]).toContain("id=two");
  expect(open).toHaveBeenCalledTimes(1);
});

it("keeps revoked and transiently unavailable results from opening another dictionary",async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({}, {status:404})).mockResolvedValueOnce(Response.json({}, {status:503}));
  vi.stubGlobal("fetch",fetcher);
  const open=vi.fn();
  render(<AssistantDictionaryMatches active userId="owner" matches={matches} locale="en" onOpen={open}/>);
  fireEvent.click(screen.getAllByRole("button")[1]);
  await screen.findByText(/no longer available/i);
  expect(screen.getAllByRole("button")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button"));
  await screen.findByText(/try again/i);
  expect(screen.getByRole("button")).toBeTruthy();
  expect(open).not.toHaveBeenCalled();
});
