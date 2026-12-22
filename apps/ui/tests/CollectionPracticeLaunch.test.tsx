import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { CollectionPracticeLaunch } from "@/components/training/CollectionPracticeLaunch";
import { AccountMaterialProvider } from "@/components/practice/material/AccountMaterialProvider";
import { fetchEnabledCuratedTrainingListIds } from "@/lib/training/material/curatedTraining";
import { getWordMapCopy } from "@/components/words/copy";

vi.mock("@/lib/training/material/curatedTraining", () => ({fetchEnabledCuratedTrainingListIds:vi.fn()}));

function props() {
  return {
    collection:{listId:"selected", title:"Op school", language:"nl", level:"A2", count:12, slug:"school", version:"v1"},
    language:"en" as const, available:true, readiness:"ready" as const,
    onStart:vi.fn(async () => "started" as const),
    onStarted:vi.fn(), onClose:vi.fn(), onRetryRecovery:vi.fn(),
  };
}

test("Play starts just once without a switch prompt", async () => {
  const request = props();
  render(<React.StrictMode><CollectionPracticeLaunch {...request} /></React.StrictMode>);
  await waitFor(() => expect(request.onStarted).toHaveBeenCalledOnce());
  expect(request.onStart).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("Play waits for readiness, then starts directly without further input", async () => {
  const request = props();
  const view = render(<CollectionPracticeLaunch {...request} readiness="waiting" />);
  expect(request.onStart).not.toHaveBeenCalled();
  view.rerender(<CollectionPracticeLaunch {...request} />);
  await waitFor(() => expect(request.onStarted).toHaveBeenCalledOnce());
  view.rerender(<CollectionPracticeLaunch {...request} />);
  expect(request.onStart).toHaveBeenCalledOnce();
  expect(request.onClose).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("recovery failure or a revoked collection cannot start a new session", () => {
  const request = props();
  const view = render(<CollectionPracticeLaunch {...request} readiness="error" />);
  fireEvent.click(screen.getByRole("button",{name:"Try again"}));
  expect(request.onRetryRecovery).toHaveBeenCalledOnce();
  view.rerender(<CollectionPracticeLaunch {...request} available={false} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Source unavailable");
  expect(screen.queryByRole("button",{name:/Start|Continue/})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
  expect(request.onClose).toHaveBeenCalledOnce();
  expect(request.onStart).not.toHaveBeenCalled();
});

test.each(["empty","failed"] as const)("a %s start stays in the Library", async result => {
  const request = props();
  render(<CollectionPracticeLaunch {...request} onStart={async () => result} />);
  const copy = getWordMapCopy("en");
  expect(await screen.findByRole("alert")).toHaveTextContent(result === "empty" ? copy.emptyPlan : copy.launchFailed);
  expect(request.onStarted).not.toHaveBeenCalled();
});

test("a late start cannot navigate away from a newer destination", async () => {
  const request = props();
  let resolve!: (result:"started") => void;
  const start = new Promise<"started">(done => {resolve=done;});
  const view = render(<CollectionPracticeLaunch {...request} onStart={() => start}/>);
  view.unmount();
  await act(async () => resolve("started"));
  expect(request.onStarted).not.toHaveBeenCalled();
});

test("a request dismissed during recovery never launches", () => {
  const request = props();
  const view = render(<CollectionPracticeLaunch {...request} readiness="waiting" />);
  view.unmount();
  expect(request.onStart).not.toHaveBeenCalled();
  expect(request.onStarted).not.toHaveBeenCalled();
});

test.each([true, false])("a direct Pick retries its new training check before dispatch (enabled=%s)", async allowed => {
  const request = props();
  const read = vi.mocked(fetchEnabledCuratedTrainingListIds).mockReset();
  let resolve!: (ids:string[]) => void;
  read.mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(new Promise(done => {resolve = done;}));
  const repository = {
    load: async () => ({revision:1, document:{schemaVersion:1 as const, learningLanguages:[], disabledDictionaryIds:[]}}),
    save: vi.fn(),
    languages: async () => [{code:"nl", label:"Dutch", dictionaryCount:1, curatedListCount:2, userListCount:0, hasTrainingEligibleLists:true}],
  };
  render(<AccountMaterialProvider userId="learner" repository={repository}>
    <CollectionPracticeLaunch {...request} curated={{languageCode:"nl", value:"curated:selected"}} />
  </AccountMaterialProvider>);
  fireEvent.click(await screen.findByRole("button", {name:"Try again"}));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(request.onStart).not.toHaveBeenCalled();
  expect(request.onRetryRecovery).not.toHaveBeenCalled();
  await act(async () => resolve(allowed ? ["selected"] : ["other"]));
  if (allowed) {
    await waitFor(() => expect(request.onStarted).toHaveBeenCalledOnce());
    expect(request.onStart).toHaveBeenCalledOnce();
  } else {
    expect(await screen.findByRole("alert")).toHaveTextContent("Source unavailable");
    expect(screen.getByRole("heading", {name:request.collection.title})).toBeVisible();
    expect(request.onStart).not.toHaveBeenCalled();
    expect(request.onStarted).not.toHaveBeenCalled();
  }
});
