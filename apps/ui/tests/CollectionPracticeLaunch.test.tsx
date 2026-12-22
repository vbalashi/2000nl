import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { CollectionPracticeLaunch } from "@/components/training/CollectionPracticeLaunch";
import { AccountMaterialProvider } from "@/components/practice/material/AccountMaterialProvider";
import { fetchEnabledCuratedTrainingListIds } from "@/lib/training/material/curatedTraining";
import { getWordMapCopy } from "@/components/words/copy";

vi.mock("@/lib/training/material/curatedTraining", () => ({fetchEnabledCuratedTrainingListIds:vi.fn()}));

const paused = {sessionId:"old", name:"Daily Dutch", progress:"2/5", canContinue:true};
function props() {
  return {
    collection:{listId:"selected", title:"Op school", language:"nl", level:"A2", count:12, slug:"school", version:"v1"},
    language:"en" as const, available:true, readiness:"ready" as const,
    onStart:vi.fn(async () => "started" as const),
    onContinue:vi.fn(async () => true),
    onStarted:vi.fn(), onClose:vi.fn(), onRetryRecovery:vi.fn(),
  };
}

test("Play starts just once when recovery finds no unfinished session", async () => {
  const request = props();
  render(<React.StrictMode><CollectionPracticeLaunch {...request} /></React.StrictMode>);
  await waitFor(() => expect(request.onStarted).toHaveBeenCalledOnce());
  expect(request.onStart).toHaveBeenCalledOnce();
  expect(request.onContinue).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test.each(["Cancel", "Continue training", "Start Op school"])("late recovery offers %s before starting", async choice => {
  const request = props();
  const view = render(<CollectionPracticeLaunch {...request} readiness="waiting" />);
  expect(request.onStart).not.toHaveBeenCalled();
  view.rerender(<CollectionPracticeLaunch {...request} paused={paused} />);
  expect(screen.getByRole("dialog",{name:/Daily Dutch/})).toHaveTextContent("2/5");
  expect(request.onStart).not.toHaveBeenCalled();
  expect(request.onContinue).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole("button",{name:choice})));
  expect(request.onStart).toHaveBeenCalledTimes(choice === "Start Op school" ? 1 : 0);
  expect(request.onContinue).toHaveBeenCalledTimes(choice === "Continue training" ? 1 : 0);
  expect(request.onClose).toHaveBeenCalledTimes(choice === "Cancel" ? 1 : 0);
  expect(request.onStarted).toHaveBeenCalledTimes(choice === "Cancel" ? 0 : 1);
});

test("recovery failure or a revoked collection cannot start a replacement", () => {
  const request = props();
  const view = render(<CollectionPracticeLaunch {...request} readiness="error" />);
  fireEvent.click(screen.getByRole("button",{name:"Try again"}));
  expect(request.onRetryRecovery).toHaveBeenCalledOnce();
  view.rerender(<CollectionPracticeLaunch {...request} paused={paused} available={false} />);
  expect(screen.getByRole("button",{name:"Start Op school"})).toBeDisabled();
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

test("losing the paused session while choosing does not confirm replacement", () => {
  const request = props();
  const view = render(<CollectionPracticeLaunch {...request} paused={paused} />);
  view.rerender(<CollectionPracticeLaunch {...request} />);
  expect(request.onClose).toHaveBeenCalledOnce();
  expect(request.onStart).not.toHaveBeenCalled();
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
