import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { PickSavingContext, SavePick } from "@/components/library/catalog/SavePick";
import { topicDraft } from "@/components/words/progressClient";
import { useAccountTrainingSetups } from "@/lib/training/setups/useAccountTrainingSetups";
import { type SavedTraining, type TrainingSetupsDocument } from "@/lib/training/setups/model";

const {read, write} = vi.hoisted(() => ({read:vi.fn(), write:vi.fn()}));
vi.mock("@/lib/training/setups/client", () => ({
  fetchAccountTrainingSetups:read, saveAccountTrainingSetups:write, initializeStarterTraining:async () => "done",
}));

const pick = {listId:"one", title:"My topic", language:"nl", level:"A1", count:12, slug:"dilum-nl-cafe", version:"v1"};
const draft = topicDraft({id:pick.listId, personal:false}, ["word-to-definition"], 15);
const previous: SavedTraining = {
  id:"current", name:"Existing", languageCode:"nl", draft:{...draft, listValue:"user:one"},
};
const document:TrainingSetupsDocument = {schemaVersion:1, mainTrainingId:previous.id, trainings:[previous]};

const onOpen = vi.fn();
function Cover() {
  const account = useAccountTrainingSetups("owner");
  return <PickSavingContext.Provider value={{account, onOpen, draftFor:() => draft}}>
    <SavePick collection={pick} locale="en"/>
  </PickSavingContext.Provider>;
}

const save = () => screen.getByRole("button", {name:"Save to Training"});

beforeEach(() => {
  onOpen.mockReset();
  read.mockReset().mockResolvedValue({revision:7, document});
  write.mockReset();
});

test("saves a Pick once using the current length and directions without replacing the main training", async () => {
  let finish!: (value:unknown) => void;
  write.mockImplementation(() => new Promise(resolve => {finish=resolve;}));
  render(<Cover />);
  expect(save()).toBeDisabled();
  await waitFor(() => expect(save()).toBeEnabled());
  fireEvent.click(save());
  const pending = save();
  expect(pending.querySelector('[aria-busy="true"]')).toBeInTheDocument();
  expect(pending).toBeDisabled();
  fireEvent.click(pending);
  expect(write).toHaveBeenCalledOnce();
  const next = write.mock.calls[0][2];
  expect(write).toHaveBeenCalledWith("owner", 7, {...document, trainings:[
    {id:expect.any(String), languageCode:pick.language, name:pick.title, draft}, previous,
  ]});
  await act(async () => finish({kind:"saved",snapshot:{revision:8, document:next}}));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(next.trainings[0].id);
  fireEvent.click(save());
  expect(onOpen).toHaveBeenCalledTimes(2);
  expect(onOpen).toHaveBeenLastCalledWith(next.trainings[0].id);
  expect(write).toHaveBeenCalledOnce();
});

test("a renamed and resized Pick saved elsewhere resolves the conflict without adding a copy", async () => {
  const elsewhere = {...previous, id:"other", draft:{...draft,sessionSize:5}};
  write.mockResolvedValue({kind:"conflict",snapshot:{revision:8, document:{...document,trainings:[previous,elsewhere]}}});
  render(<Cover />);
  await waitFor(() => expect(save()).toBeEnabled());
  fireEvent.click(save());
  await waitFor(() => expect(onOpen).toHaveBeenCalledExactlyOnceWith(elsewhere.id));
  expect(save()).toBeEnabled();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(write).toHaveBeenCalledOnce();
});

test("a filtered search does not mask a whole Pick, and failed saves can be retried", async () => {
  const filtered = {...previous, draft:{...draft, librarySelection:{query:"narrow",category:"headwords"}}};
  read.mockResolvedValue({revision:7, document:{...document, trainings:[filtered]}});
  write.mockResolvedValueOnce({kind:"error"}).mockImplementation(async (_owner, _revision, next) =>
    ({kind:"saved", snapshot:{revision:8, document:next}}));
  render(<Cover />);
  await waitFor(() => expect(save()).toBeEnabled());
  fireEvent.click(save());
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(onOpen).not.toHaveBeenCalled();
  fireEvent.click(save());
  await waitFor(() => expect(onOpen).toHaveBeenCalledExactlyOnceWith(write.mock.calls[1][2].trainings[0].id));
  expect(write).toHaveBeenCalledTimes(2);
});

test("an unrelated conflict cannot open a training or take over a later account update", async () => {
  write.mockResolvedValue({kind:"conflict",snapshot:{revision:8, document}});
  render(<Cover />);
  await waitFor(() => expect(save()).toBeEnabled());
  fireEvent.click(save());
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(onOpen).not.toHaveBeenCalled();
  expect(save()).toBeEnabled();
});

test("leaving the cover while a save is pending cannot redirect the next screen", async () => {
  let finish!: (value:unknown) => void;
  write.mockImplementation(() => new Promise(resolve => {finish=resolve;}));
  const {unmount} = render(<Cover />);
  await waitFor(() => expect(save()).toBeEnabled());
  fireEvent.click(save());
  unmount();
  await act(async () => finish({kind:"saved",snapshot:{revision:8,document:write.mock.calls[0][2]}}));
  expect(onOpen).not.toHaveBeenCalled();
});
