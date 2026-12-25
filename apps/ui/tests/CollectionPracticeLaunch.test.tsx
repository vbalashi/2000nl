import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { CollectionPracticeLaunch } from "@/components/training/CollectionPracticeLaunch";
import { AccountMaterialProvider } from "@/components/practice/material/AccountMaterialProvider";
import { CollectionSelectionContext } from "@/components/library/sharing/CollectionSelectionContext";
import { readTrainingCollectionReferences } from "@/lib/collections/sharing/readableTrainingCatalog";
import { fetchEnabledCuratedTrainingListIds } from "@/lib/training/material/curatedTraining";
import { getWordMapCopy } from "@/components/words/copy";

vi.mock("@/lib/training/material/curatedTraining", () => ({fetchEnabledCuratedTrainingListIds:vi.fn()}));
vi.mock("@/lib/collections/sharing/readableTrainingCatalog", () => ({readTrainingCollectionReferences:vi.fn()}));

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

test.each(["available", "revoked", "retry"] as const)("Train resolves a received collection before starting (%s)", async outcome => {
  vi.stubEnv("NEXT_PUBLIC_COLLECTION_SHARING_ENABLED", "true");
  const read = vi.mocked(readTrainingCollectionReferences).mockReset();
  const id = "75600000-0000-4000-8000-000000000001";
  const request = {...props(), collectionValue: `user:${id}`};
  const row = {id, name: request.collection.title, ownership: "received" as const, availableItemCount: 12};
  let respond!: (rows: Awaited<ReturnType<typeof readTrainingCollectionReferences>>) => void;
  const pending = new Promise<Awaited<ReturnType<typeof readTrainingCollectionReferences>>>(resolve => { respond = resolve; });
  if (outcome === "retry") read.mockRejectedValueOnce(new Error("offline"));
  read.mockReturnValueOnce(pending);

  function Harness() {
    const [available, setAvailable] = React.useState(false);
    return <CollectionSelectionContext.Provider value={{
      userId: "learner", languageCode: "nl",
      onTrainingResolved: (_, rows) => setAvailable(rows.some(item => item.id === id)),
    }}>
      <CollectionPracticeLaunch {...request} available={available} alternatives={<span>Other collections</span>} />
    </CollectionSelectionContext.Provider>;
  }

  try {
    render(<Harness />);
    await waitFor(() => expect(read).toHaveBeenCalledWith("learner", "nl", [id], expect.any(AbortSignal)));
    if (outcome === "retry") fireEvent.click(await screen.findByRole("button", {name: "Try again"}));
    expect(screen.queryByText("Source unavailable")).toBeNull();
    expect(request.onStart).not.toHaveBeenCalled();
    expect(screen.queryByText("Other collections")).toBeNull();
    await act(async () => respond(outcome === "revoked" ? [] : [row]));
    if (outcome === "revoked") {
      expect(await screen.findByText("Source unavailable")).toBeVisible();
      expect(screen.getByText("Other collections")).toBeVisible();
      expect(request.onStart).not.toHaveBeenCalled();
    } else {
      await waitFor(() => expect(request.onStarted).toHaveBeenCalledOnce());
      expect(request.onStart).toHaveBeenCalledOnce();
    }
  } finally {
    vi.unstubAllEnvs();
  }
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

test("a failed linked collection can retry without losing its destination", async () => {
  const request = props();
  const start = vi.fn().mockResolvedValueOnce("failed").mockResolvedValueOnce("started");
  render(<CollectionPracticeLaunch {...request} onStart={start} alternatives={<span>Collections</span>} />);
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  await waitFor(() => expect(request.onStarted).toHaveBeenCalledOnce());
  expect(request.onClose).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledTimes(2);
});
