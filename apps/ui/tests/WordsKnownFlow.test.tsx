import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { WordsKnownFlow } from "@/components/training/wordlist/WordsKnownFlow";
import { onPlatformV2CardStateChanged } from "@/lib/platform/platformV2CardStateChanges";
import type { WordsKnownAction } from "@/lib/platform/wordsKnownClient";

const { preview, receipt, verify } = vi.hoisted(() => ({preview: vi.fn(), receipt: vi.fn(), verify: vi.fn()}));
vi.mock("@/lib/platform/wordsKnownClient", () => ({prepareWordsKnown: preview, wordsKnownReceipt: receipt}));
vi.mock("@/lib/training/listService", () => ({fetchUserLists:verify}));
const planId = "00000000-0000-4000-8000-000000000001";
const newer = "00000000-0000-4000-8000-000000000002";
const plan = {
  status:"preview", planId, articleCount:16, meaningCount:18, changedMeaningCount:12, changedDirectionCount:19,
  knownBefore:6, knownAfter:18, knownInDirection:6, protectedDirectionCount:0,
};
const selection = {all:true,groups:["excluded"],category:"browse" as const,language:"nl",dictionaryIds:null,
  material:{kind:"collection" as const,id:"lesson",collectionType:"user" as const,progress:"remaining" as const,contains:"name"},
  filters:{parts:[],article:null},query:""};
function Harness({user="owner",initial="mark",changed=vi.fn()}:{user?:string;initial?:WordsKnownAction | null;changed?:()=>void}) {
  const [action, setAction] = React.useState(initial);
  return <WordsKnownFlow key={user} userId={user} language="en" action={action} source="Lesson" selection={selection}
    onClose={() => setAction(null)} onChanged={changed} onInvalidated={changed}/>;
}
const button = (name:string | RegExp) => screen.findByRole("button",{name});
beforeEach(() => {
  sessionStorage.clear();
  preview.mockReset().mockResolvedValue(plan);
  receipt.mockReset().mockResolvedValue({...plan,status:"committed"});
  verify.mockReset().mockResolvedValue([]);
});
test("confirms both directions for the full selection and undoes only the saved plan", async () => {
  const changed=vi.fn(), published=vi.fn();
  const unsubscribe = onPlatformV2CardStateChanged(published);
  try {
    render(<Harness changed={changed}/>);
    const confirm = await button("Mark 12 meanings as known");
    expect(preview).toHaveBeenCalledWith("owner",{...selection,action:"mark",directions:["word-to-definition","definition-to-word"]},expect.any(AbortSignal));
    expect(screen.getByText(/16 articles/)).toBeVisible();
    expect(screen.getByText("19")).toBeVisible();
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    const undo = await button("Undo");
    expect(receipt).toHaveBeenCalledOnce();
    expect(receipt).toHaveBeenCalledWith("owner",planId,"confirm");
    expect(screen.queryByRole("dialog")).toBeNull();
    receipt.mockResolvedValueOnce({...plan,status:"undone",changedMeaningCount:9});
    fireEvent.click(undo);
    await screen.findByText(/Restored: 9 meanings/);
    expect(receipt).toHaveBeenLastCalledWith("owner",planId,"undo");
    expect(changed).toHaveBeenCalledTimes(2);
    expect(published).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button",{name:"Undo"})).toBeNull();
  } finally { unsubscribe(); }
});
test("a delayed direction preview cannot replace the last explicit choice", async () => {
  let finish!: (value:unknown)=>void;
  preview.mockResolvedValueOnce(plan).mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}))
    .mockResolvedValueOnce({...plan,planId:newer,changedMeaningCount:9,changedDirectionCount:9,knownAfter:8,knownInDirection:9,protectedDirectionCount:1});
  render(<Harness/>);
  await button("Mark 12 meanings as known");
  fireEvent.click(await button(/Direction: Both directions/));
  fireEvent.click(screen.getByRole("menuitemradio",{name:"Word → Meaning"}));
  expect(screen.queryByRole("button",{name:"Mark 12 meanings as known"})).toBeNull();
  fireEvent.click(await button(/Direction: Word/));
  fireEvent.click(screen.getByRole("menuitemradio",{name:"Meaning → Word"}));
  await button("Mark 9 meanings in this direction");
  await act(async () => finish(plan));
  expect(preview.mock.calls[1][2].aborted).toBe(true);
  expect(preview.mock.calls[2][1].directions).toEqual(["definition-to-word"]);
  expect(screen.getByText(/after this change: 8/)).toBeVisible();
  expect(screen.getByText(/Skipped directions: 1/)).toBeVisible();
  fireEvent.click(await button("Mark 9 meanings in this direction"));
  await button("Undo");
  expect(receipt).toHaveBeenCalledWith("owner",newer,"confirm");
});
test("a stale confirmation recalculates and requires another explicit confirmation", async () => {
  preview.mockResolvedValueOnce(plan).mockResolvedValueOnce({...plan,planId:newer,changedMeaningCount:7});
  receipt.mockRejectedValueOnce(new Error("selection_changed"));
  render(<Harness/>);
  fireEvent.click(await button("Mark 12 meanings as known"));
  const confirm = await button("Mark 7 meanings as known");
  expect(screen.getByRole("alert")).toHaveTextContent("matching meanings changed");
  expect(receipt).toHaveBeenCalledOnce();
  fireEvent.click(confirm);
  await button("Undo");
  expect(receipt).toHaveBeenLastCalledWith("owner",newer,"confirm");
});
test("removing prior marks excludes protected cards and does not create a zero-change write", async () => {
  preview.mockResolvedValueOnce({...plan,changedMeaningCount:0,changedDirectionCount:0,knownAfter:6,protectedDirectionCount:3});
  render(<Harness initial="remove"/>);
  expect(await button("Nothing to change")).toBeDisabled();
  expect(preview.mock.calls[0][1].action).toBe("remove");
  expect(screen.getByText("Still known after removal")).toBeVisible();
  fireEvent.click(await button("Cancel"));
  expect(receipt).not.toHaveBeenCalled();
});
test("an interrupted confirmation is recoverable after remount without an automatic write", async () => {
  receipt.mockRejectedValueOnce(new Error("timeout"));
  const view=render(<Harness initial="remove"/>);
  fireEvent.click(await button("Remove marks from 12 meanings"));
  await button("Check result");
  view.unmount();
  const second=render(<Harness user="different" initial={null}/>);
  expect(screen.queryByRole("button",{name:"Check result"})).toBeNull();
  second.rerender(<Harness user="owner" initial={null}/>);
  fireEvent.click(await button("Retry confirmed change"));
  await screen.findByText("Manual marks removed: 12 meanings");
  expect(receipt.mock.calls).toEqual([["owner",planId,"confirm"],["owner",planId,"read"]]);
  expect(sessionStorage.getItem("words-known-confirm:owner")).toBeNull();
});
test("an interrupted Undo can only retry its own operation", async () => {
  render(<Harness/>);
  fireEvent.click(await button("Mark 12 meanings as known"));
  const undo=await button("Undo");
  receipt.mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce({...plan,status:"committed"}).mockResolvedValueOnce({...plan,status:"undone"});
  fireEvent.click(undo);
  fireEvent.click(await button("Retry confirmed change"));
  await screen.findByText(/Restored:/);
  expect(receipt.mock.calls.map(call=>call[2])).toEqual(["confirm","undo","read","undo"]);
});
test("Back dismisses the direction menu before cancelling the preview, without writing", async () => {
  await waitFor(()=>expect(history.state?.__backLayer).toBeUndefined());
  history.pushState({},"","/?destination=library");
  render(<Harness/>);
  fireEvent.click(await button(/Direction: Both directions/));
  await waitFor(()=>expect(history.state?.__backLayer).toBe(2));
  history.back();
  await waitFor(()=>expect(screen.queryByRole("menu")).toBeNull());
  expect(screen.getByRole("dialog")).toBeVisible();
  history.back();
  await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
  expect(receipt).not.toHaveBeenCalled();
});
test("an expired plan cannot trigger another write", async () => {
  sessionStorage.setItem("words-known-confirm:owner",JSON.stringify({planId,action:"mark",operation:"confirm"}));
  receipt.mockResolvedValueOnce({status:"expired",planId});
  render(<Harness initial={null}/>);
  fireEvent.click(await button("Retry confirmed change"));
  await screen.findByText("This action has expired.");
  expect(receipt.mock.calls).toEqual([["owner",planId,"read"]]);
  expect(sessionStorage.getItem("words-known-confirm:owner")).toBeNull();
});

test("switching straight back to both directions waits for a new plan",async () => {
  let finish!: (value:unknown)=>void;
  preview.mockResolvedValueOnce(plan).mockReturnValueOnce(new Promise(()=>{}))
    .mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
  render(<Harness/>);
  await button("Mark 12 meanings as known");
  fireEvent.click(await button(/Direction: Both directions/));
  fireEvent.click(screen.getByRole("menuitemradio",{name:"Word → Meaning"}));
  fireEvent.click(await button(/Direction: Word/));
  fireEvent.click(screen.getByRole("menuitemradio",{name:"Both directions"}));
  expect(screen.queryByRole("button",{name:"Mark 12 meanings as known"})).toBeNull();
  expect(screen.getByRole("button",{name:"Mark as known"})).toBeDisabled();
  await act(async () => finish({...plan,planId:newer}));
  fireEvent.click(await button("Mark 12 meanings as known"));
  await button("Undo");
  expect(receipt).toHaveBeenCalledWith("owner",newer,"confirm");
});

test("revoked access closes the confirmation and cannot retry it",async () => {
  receipt.mockRejectedValueOnce(new Error("selection_unavailable"));
  render(<Harness/>);
  fireEvent.click(await button("Mark 12 meanings as known"));
  await screen.findByText(/no longer available|could not be loaded/i);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button",{name:"Retry confirmed change"})).toBeNull();
  expect(sessionStorage.getItem("words-known-confirm:owner")).toBeNull();
});

test("an invalidated exclusion resets the selection after a failed recalculation", async () => {
  const changed=vi.fn();
  preview.mockResolvedValueOnce(plan).mockRejectedValueOnce(new Error("selection_changed"));
  receipt.mockRejectedValueOnce(new Error("selection_changed"));
  render(<Harness changed={changed}/>);
  fireEvent.click(await button("Mark 12 meanings as known"));
  await waitFor(() => expect(changed).toHaveBeenCalledOnce());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(preview).toHaveBeenCalledTimes(2);
  expect(receipt).toHaveBeenCalledOnce();
});
test("growth past the limit is a definitive rejection, not an interrupted write", async () => {
  const changed=vi.fn();
  receipt.mockRejectedValueOnce(new Error("selection_too_broad"));
  render(<Harness changed={changed}/>);
  fireEvent.click(await button("Mark 12 meanings as known"));
  await screen.findByText(/Select up to 2,500 articles/);
  expect(sessionStorage.getItem("words-known-confirm:owner")).toBeNull();
  expect(changed).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});
test("partial Undo reports the directions preserved after later actions", async () => {
  render(<Harness/>);
  fireEvent.click(await button("Mark 12 meanings as known"));
  const undo=await button("Undo");
  receipt.mockResolvedValueOnce({...plan,status:"undone",changedMeaningCount:1,changedDirectionCount:1,protectedDirectionCount:1});
  fireEvent.click(undo);
  await screen.findByText(/Skipped directions: 1/);
  expect(screen.getByRole("status")).toHaveTextContent("Restored: 1 meaning");
});
