import {goBackFrom} from "./support/trainingBack";
import React from "react";
import { TrainingInteractionPreferencesProvider, defaultTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  TrainingTodaySetup,
  type TrainingSetupDraft,
} from "@/components/training/pilot/TrainingTodaySetup";
import type { TrainingSetupsDocument, TrainingSetupsSnapshot } from "@/lib/training/setups/model";
import { EMPTY_LIBRARY_ENTRY_FILTERS } from "@/lib/platform/librarySearchScope";
import { librarySelectionToTraining } from "@/lib/vocabulary/libraryTrainingHandoff";
const { enabledCuratedIds } = vi.hoisted(() => ({ enabledCuratedIds: vi.fn(async () => ["nt2", "mixed"]) }));
vi.mock("@/lib/training/material/curatedTraining", () => ({fetchEnabledCuratedTrainingListIds: enabledCuratedIds}));
const { availabilityRequests, availabilityCounts } = vi.hoisted(() => ({ availabilityRequests: vi.fn(), availabilityCounts: {dueToday:8,totalReviews:120,newCards:20,freeMaterialLimited:false,collectionMeaningsOutsideFree:0,totalMeanings:undefined as number|undefined} }));
vi.mock("@/lib/training/availability/useTrainingAvailability",()=>({useTrainingAvailability:(input: { enabled: boolean })=>{availabilityRequests(input);if (!input.enabled) return {status:"idle",reload:vi.fn()};return {status:"ready",value:{...availabilityCounts,studyDay:"2026-10-03",timezone:"Europe/Amsterdam",asOf:"2026-10-03T10:00:00Z"},refreshing:false,refreshFailed:false,reload:vi.fn()};}}));
const { accounts, saveFailure } = vi.hoisted(() => ({ accounts: new Map<string, TrainingSetupsSnapshot>(), saveFailure: { enabled: false } }));
vi.mock("@/lib/training/setups/client", () => ({
  initializeStarterTraining: async () => "done", fetchAccountTrainingSetups: async (userId: string) => accounts.get(userId) ?? { revision: 0, document: { schemaVersion: 1, trainings: [], mainTrainingId: null } },
  saveAccountTrainingSetups: async (userId: string, revision: number, document: TrainingSetupsDocument) => {
    if (saveFailure.enabled) return { kind: "error" };
    const current = accounts.get(userId);
    if (current && current.revision !== revision) return { kind: "conflict", snapshot: current };
    const snapshot = { revision: revision + 1, document };
    accounts.set(userId, snapshot);
    return { kind: "saved", snapshot };
  },
}));
const dialogPrototype=HTMLDialogElement.prototype;
const showModalDescriptor=Object.getOwnPropertyDescriptor(dialogPrototype,"showModal"),closeDescriptor=Object.getOwnPropertyDescriptor(dialogPrototype,"close");
beforeAll(()=>{Object.defineProperties(dialogPrototype,{showModal:{configurable:true,value(){this.setAttribute("open","");}},close:{configurable:true,value(){this.removeAttribute("open");}}});});
afterAll(()=>{if(showModalDescriptor)Object.defineProperty(dialogPrototype,"showModal",showModalDescriptor);else Reflect.deleteProperty(dialogPrototype,"showModal");if(closeDescriptor)Object.defineProperty(dialogPrototype,"close",closeDescriptor);else Reflect.deleteProperty(dialogPrototype,"close");});
beforeEach(() => {HTMLElement.prototype.scrollIntoView=vi.fn();enabledCuratedIds.mockClear();accounts.clear();saveFailure.enabled=false;Object.assign(availabilityCounts,{dueToday:8,totalReviews:120,newCards:20,freeMaterialLimited:false,collectionMeaningsOutsideFree:0,totalMeanings:undefined});availabilityRequests.mockClear();vi.stubGlobal("matchMedia",vi.fn(()=>({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()})));});
const seedAccount = (userId: string, trainings: unknown[]) => accounts.set(userId, { revision: 0, document: { schemaVersion: 1, trainings: trainings.map((item: any) => ({ ...item, languageCode: "nl" })), mainTrainingId: null } });

const initialDraft: TrainingSetupDraft = {
  scenarioId: "understanding",
  modes: ["word-to-definition"],
  cardFilter: "both",
  listValue: "curated:nt2",
  newReviewRatio: 2,
  dateWindow: "all",
  sourceValue: "all",
};
const dictionaryA = "00000000-0000-4000-8000-0000000000a1";
const dictionaryB = "00000000-0000-4000-8000-0000000000b2";
const dictionaryLost = "00000000-0000-4000-8000-0000000000c3";

const baseProps = {
  interfaceLanguage: "en" as const,
  status: "ready" as const,
  initialDraft,
  stats: {
    newWordsToday: 4,
    newCardsToday: 5,
    learningStartedToday: 4,
    graduatedNewWordsToday: 0,
    dailyNewLimit: 10,
    reviewWordsDone: 6,
    reviewCardsDone: 7,
    reviewWordsDue: 8,
    reviewCardsDue: 9,
    totalWordsLearned: 120,
    totalWordsInList: 2000,
  },
  scenarios: [
    {
      value: "understanding",
      label: "Meaning",
      modes: ["word-to-definition" as const, "definition-to-word" as const],
    },
    {
      value: "listening",
      label: "Listening",
      modes: ["listen-recognize" as const],
    },
  ],
  lists: [{ value: "curated:nt2", label: "NT2 2000" }],
  sources: [{ value: "source:video-1", label: "Dutch lesson 1" }],
  onContinue: vi.fn(),
  onStart: vi.fn(),
  onRetry: vi.fn(),
};

// Start uses the draft immediately; saving a named recipe is independent.
const calculateAndStart = async () => {fireEvent.click(await screen.findByRole("button", {name:"Start training"}));};
const reopenCalculatedTraining = async () => {if(screen.queryByRole("button",{name:"Create training"}))fireEvent.click(screen.getAllByRole("button",{name:/^Edit /})[0]);};

function openWordParts(){
 const section=screen.queryByRole("button",{name:/^Part of speech/});
 if(section?.getAttribute("aria-expanded")==="false")fireEvent.click(section);
}

test("Back dismisses the save prompt, then the editor, without starting or saving", async () => {
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId="back-editor" trainingLanguageCode="nl" onStart={onStart} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  const save = await screen.findByRole("button", { name: "Save training" });
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  await waitFor(() => expect(history.state?.__backLayer).toBe(2));
  expect(screen.getByRole("dialog")).toBeVisible();
  history.back();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(save).toBeVisible();
  history.back();
  await screen.findByRole("button", { name: "Create training" });
  expect(accounts.has("back-editor")).toBe(false);
  expect(onStart).not.toHaveBeenCalled();
});

test("Back keeps the edited name of a saved training until explicit discard", async () => {
  const owner = "protected-rename";
  seedAccount(owner, [{id: "saved", name: "Original", draft: initialDraft}]);
  render(<TrainingTodaySetup {...baseProps} userId={owner} trainingLanguageCode="nl" />);
  fireEvent.click((await screen.findAllByRole("button", {name: "Edit Original"}))[0]);
  fireEvent.click(await screen.findByRole("button", {name: "Training name"}));
  fireEvent.change(screen.getByRole("textbox", {name: "Training name"}), {target: {value: "New name"}});
  await goBackFrom(2);
  await goBackFrom(1);
  fireEvent.click(screen.getByRole("button", {name: "Keep editing"}));
  expect(screen.getByRole("heading", {name: "New name"})).toBeVisible();
  await goBackFrom(1);
  fireEvent.click(screen.getByRole("button", {name: "Discard"}));
  await screen.findByRole("button", {name: "Create training"});
  expect(accounts.get(owner)?.document.trainings[0].name).toBe("Original");
});

test("Back keeps a new training name in the save dialog", async () => {
  render(<TrainingTodaySetup {...baseProps} userId="new-name" trainingLanguageCode="nl" />);
  fireEvent.click(await screen.findByRole("button", {name: "Create training"}));
  const save = await screen.findByRole("button", {name: "Save training"});
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  const input = screen.getByRole("textbox", {name: "Training name"});
  fireEvent.change(input, {target: {value: "My words"}});
  await goBackFrom(2);
  expect(screen.getByRole("dialog", {name: "Discard unsaved changes?"})).toBeVisible();
  await goBackFrom(3);
  expect(input).toHaveValue("My words");
  expect(accounts.has("new-name")).toBe(false);
});

test("choosing a video commits only its source ID through the regular Start flow", async () => {
  const onStart = vi.fn();
  const sources = [{ value: "source:ec1190ce-af8f-43e9-9e0a-fdf89b035c03", label: "00000000001", youtubeId: "00000000001" }];
  render(<TrainingTodaySetup {...baseProps} userId="video-filter" sources={sources} trainingLanguageCode="nl" onStart={onStart}/>);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Filters / }));
  fireEvent.click(screen.getByText("YouTube", { selector: "summary" }));
  fireEvent.click(await screen.findByRole("button", {name: "00000000001"}));
  expect(onStart).not.toHaveBeenCalled();
  await calculateAndStart();
  expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ sourceValue: sources[0].value }));
});

test("the approved builder filters Dutch word families and passes them to Start", async () => {
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId="filters" trainingLanguageCode="nl" onStart={onStart} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Filters / }));
  openWordParts();
  expect(screen.getByRole("button", { name: "Verbs" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Noun subfilters" })).toBeEnabled();
  openWordParts();
  fireEvent.click(screen.getByRole("button", { name: "Verbs" }));
  fireEvent.click(screen.getByRole("button", { name: "Noun subfilters" }));
  fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "de" }));
  expect(screen.queryByRole("menu")).toBeNull();
  await calculateAndStart();
  expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ partOfSpeech: ["ww", "zn"], nounArticles: ["de"] }));
});

test("the approved builder sends the selected mode and a custom finite session size", async () => {
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId="finite-mode" trainingLanguageCode="nl" onStart={onStart} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Exercises / }));
  fireEvent.click(screen.getByRole("button", { name: /^Reverse / }));
  fireEvent.click(screen.getByRole("button", { name: /^Session / }));
  fireEvent.change(screen.getByRole("slider", { name: "Session size" }), { target: { value: "0" } });
  await calculateAndStart();
  expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ modes: ["word-to-definition", "definition-to-word"], sessionSize: 5 }));
});

test("the mix slider preserves its endpoints and middle ratios", async () => {
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId="mix-stops" trainingLanguageCode="nl" onStart={onStart} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Session / }));
  const mix = screen.getByRole("slider", { name: "New / review balance" });
  fireEvent.change(mix, { target: { value: "6" } });
  await calculateAndStart();
  expect(onStart).toHaveBeenLastCalledWith(expect.objectContaining({ cardFilter: "new", newReviewRatio: 2 }));
  await reopenCalculatedTraining();
  fireEvent.change(screen.getByRole("slider", { name: "New / review balance" }), { target: { value: "1" } });
  await calculateAndStart();
  expect(onStart).toHaveBeenLastCalledWith(expect.objectContaining({ cardFilter: "both", newReviewRatio: 5 }));
});

test("an existing one-to-four mix remains representable and is sent to Start", async () => {
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} initialDraft={{ ...initialDraft, newReviewRatio: 4 }} userId="mix-four" trainingLanguageCode="nl" onStart={onStart} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Session / }));
  expect(screen.getByRole("slider", { name: "New / review balance" })).toHaveValue("2");
  await calculateAndStart();
  expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ newReviewRatio: 4 }));
});

test("all available cards preserves the mix, and changing the mix preserves all available size", async () => {
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId="all-due" trainingLanguageCode="nl" onStart={onStart} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Session / }));
  fireEvent.change(screen.getByRole("slider", { name: "Session size" }), { target: { value: "8" } });
  await calculateAndStart();
  expect(onStart).toHaveBeenLastCalledWith(expect.objectContaining({ cardFilter: "both", sessionSize: "all-due-today" }));
  await reopenCalculatedTraining();
  fireEvent.change(screen.getByRole("slider", { name: "New / review balance" }), { target: { value: "4" } });
  await calculateAndStart();
  expect(onStart).toHaveBeenLastCalledWith(expect.objectContaining({ cardFilter: "both", sessionSize: "all-due-today" }));
});

test("a blocked start leaves the builder usable and never launches", async () => {
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId="blocked" trainingLanguageCode="nl" startBlocked onStart={onStart} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Filters / }));
  openWordParts();
  expect(screen.getByRole("button", { name: "Verbs" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Start training" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Start training" }));
  expect(onStart).not.toHaveBeenCalled();
});

test("a pending Start stays disabled until its first request completes", async () => {
  const userId = "pending-start";
  seedAccount(userId, []);
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId={userId} trainingLanguageCode="nl" initialView="setup" startPending onStart={onStart} />);
  const start = await screen.findByRole("button", { name: "Start training" });
  expect(start).toBeDisabled();
  fireEvent.click(start);
  expect(onStart).not.toHaveBeenCalled();
});

test("overview availability pauses for an in-flight Start and resumes on settle", async () => {
  const props = { ...baseProps, userId: "availability-start", trainingLanguageCode: "nl", hasOwnedSession: false };
  const view = render(<TrainingTodaySetup {...props} />);
  await screen.findByRole("button", { name: "Create training" });
  await waitFor(() => expect(availabilityRequests).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true })));

  view.rerender(<TrainingTodaySetup {...props} startPending />);
  expect(availabilityRequests).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));

  view.rerender(<TrainingTodaySetup {...props} startPending={false} />);
  expect(availabilityRequests).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true }));
});

test("Back protects a new recipe until the learner explicitly discards the edits", async () => {
  render(<TrainingTodaySetup {...baseProps} userId="back-discards" trainingLanguageCode="nl" hasOwnedSession={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Filters / }));
  openWordParts();
  fireEvent.click(screen.getByRole("button", { name: "Verbs" }));
  await goBackFrom(1);
  expect(screen.getByRole("dialog", {name: "Discard unsaved changes?"})).toBeVisible();
  await goBackFrom(2);
  expect(screen.getByRole("button", { name: "Verbs" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Back to Training" }));
  const confirmation = screen.getByRole("dialog", { name: "Discard unsaved changes?" });
  fireEvent.click(within(confirmation).getByRole("button", { name: "Discard" }));
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Filters / }));
  openWordParts();
  expect(screen.getByRole("button", { name: "Verbs" })).toHaveAttribute("aria-pressed", "false");
}, 10_000);

test("a failed start returns to the overview with a retry for card preparation", async () => {
  const onRetryCard = vi.fn();
  const onStart = vi.fn().mockResolvedValue(false);
  render(<TrainingTodaySetup {...baseProps} userId="failed-start" trainingLanguageCode="nl" hasOwnedSession={false}
    cardPreparationStatus="error" onRetryCard={onRetryCard} onStart={onStart} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  await calculateAndStart();
  expect(await screen.findByRole("button", { name: "Create training" })).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("The next card could not be prepared.");
  fireEvent.click(screen.getByRole("button", { name: "Retry card preparation" }));
  expect(onRetryCard).toHaveBeenCalledOnce();
});

test.each([
  ["training_session_start_timeout", "The selected training did not start because the server took too long."],
  ["training_grade_delivery_pending", "Your previous rating is still being saved."],
  ["training_scope_update_failed", "The selected training could not be started."],
  ["training_idiom_start_failed", "The selected training could not be started."],
  ["training_sentences_start_failed", "The selected training could not be started."],
  ["training_material_unavailable", "Selected material is unavailable."],
  ["training_no_matching_cards", "No cards match this training."],
])("a failed selected setup shows %s and retries the same draft", async (startError, message) => {
  const selectedDraft: TrainingSetupDraft = { ...initialDraft, cardFilter: "review", newReviewRatio: 4 };
  const onStart = vi.fn().mockResolvedValue(false);
  const props = { ...baseProps, userId: "retry-selected-start", trainingLanguageCode: "nl", hasOwnedSession: false,
    initialView: "setup" as const, initialDraft: selectedDraft, onStart };
  const view = render(<TrainingTodaySetup {...props} />);
  await calculateAndStart();
  await screen.findByRole("button", { name: "Create training" });
  view.rerender(<TrainingTodaySetup {...props} startError={startError} />);

  expect(screen.getByRole("alert")).toHaveTextContent(message);
  expect(screen.getByRole("alert")).toHaveTextContent("NT2 2000");
  fireEvent.click(screen.getByRole("button", { name: "Retry starting this training" }));
  await waitFor(() => expect(onStart).toHaveBeenCalledTimes(2));
  expect(onStart.mock.calls[0]?.[0]).toEqual(expect.objectContaining(selectedDraft));
  expect(onStart.mock.calls[1]).toEqual(onStart.mock.calls[0]);
});

test.each(["language", "account"] as const)("a failed start retry is cleared when its %s context changes", async (changedContext) => {
  const onStart = vi.fn().mockResolvedValue(false);
  const props = { ...baseProps, userId: "stale-retry-owner", trainingLanguageCode: "nl",
    hasOwnedSession: false, initialView: "setup" as const, onStart };
  const view = render(<TrainingTodaySetup {...props} />);
  await calculateAndStart();
  await screen.findByRole("button", { name: "Create training" });
  view.rerender(<TrainingTodaySetup {...props} startError="training_session_start_timeout" />);
  expect(await screen.findByRole("button", { name: "Retry starting this training" })).toBeInTheDocument();

  const changedProps = changedContext === "language"
    ? { ...props, trainingLanguageCode: "en" }
    : { ...props, userId: "different-account" };
  view.rerender(<TrainingTodaySetup {...changedProps} startError="training_session_start_timeout" />);
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Retry starting this training" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  expect(onStart).toHaveBeenCalledTimes(1);
});

test("a failed Translation start keeps the paused Idioms session and retries the selected draft", async () => {
  const idiomDraft: TrainingSetupDraft = {
    ...initialDraft,
    family: "idiom",
    scenarioId: "idiom",
    modes: ["word-to-definition"],
  };
  const onStart = vi.fn().mockResolvedValue(false);
  const props = {
    ...baseProps,
    userId: "retry-translation-start",
    trainingLanguageCode: "nl",
    hasOwnedSession: true,
    ownedSession: { id: "paused-idiom-run", completed: 2, total: 10, draft: idiomDraft },
    activeSessionLabel: "Example Dictionary Idioms",
    translationTargetLanguageCode: "en",
    scenarios: [...baseProps.scenarios,
      { value: "idiom", label: "Idioms", modes: ["word-to-definition" as const] },
      { value: "sentences", label: "Translation", modes: ["word-to-definition" as const] }],
    onStart,
  };
  const view = render(<TrainingTodaySetup {...props} />);
  expect(await screen.findByText("Example Dictionary Idioms")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Exercises / }));
  fireEvent.click(screen.getByRole("button", { name: "Translation" }));
  fireEvent.click(screen.getByRole("button", { name: "Start training" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await screen.findByRole("button", { name: "Create training" });
  expect(onStart).toHaveBeenCalledOnce();
  view.rerender(<TrainingTodaySetup {...props} startError="training_session_start_timeout" />);

  expect(screen.getByRole("alert")).toHaveTextContent("NT2 2000");
  expect(screen.getByText("Example Dictionary Idioms")).toBeInTheDocument();
  const selectedTranslationDraft = onStart.mock.calls[0]?.[0];
  expect(selectedTranslationDraft).toEqual(expect.objectContaining({ family: "word-in-context", scenarioId: "understanding" }));
  fireEvent.click(screen.getByRole("button", { name: "Retry starting this training" }));
  await waitFor(() => expect(onStart).toHaveBeenCalledTimes(2));
  expect(onStart.mock.calls[1]?.[0]).toEqual(selectedTranslationDraft);
});

test("a missing collection stays selected and blocked until replaced", async () => {
  const userId = "missing-collection";
  seedAccount(userId, [{ id: "missing", name: "Missing collection", draft: { ...initialDraft, listValue: "user:missing" } }]);
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId={userId} trainingLanguageCode="nl" hasOwnedSession={false} onStart={onStart} />);
  expect(await screen.findByRole("heading", { name: "Missing collection", level: 2 })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Start training" })).toBeDisabled();
  fireEvent.click((await screen.findAllByRole("button", { name: "Edit Missing collection" }))[0]);
  expect(screen.getAllByText("Selected material is unavailable. Choose another before starting.").length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "Start training" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  expect(accounts.get(userId)?.document.trainings[0].draft.listValue).toBe("user:missing");
  fireEvent.click(screen.getByRole("button", { name: /^Source / }));
  fireEvent.click(screen.getByRole("button", { name: "NT2 2000" }));
  await calculateAndStart();
  expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ listValue: "curated:nt2" }), "Missing collection");
});

test("an idiom recipe starts with its own family and finite size", async () => {
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId="idiom-family" trainingLanguageCode="nl" hasOwnedSession={false} onStart={onStart}
    scenarios={[...baseProps.scenarios, { value: "idiom", label: "Idioms", modes: ["word-to-definition", "definition-to-word"] }]} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Exercises / }));
  fireEvent.click(screen.getByRole("button", { name: "Idioms" }));
  await calculateAndStart();
  expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ family: "idiom", scenarioId: "idiom", sessionSize: 15 }));
});

test("an idiom recipe keeps its family and selected modes after saving and reopening", async () => {
  const userId = "idiom-recipe-round-trip";
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId={userId} trainingLanguageCode="nl" hasOwnedSession={false} onStart={onStart}
    scenarios={[...baseProps.scenarios, { value: "idiom", label: "Idioms", modes: ["word-to-definition", "definition-to-word"] }]} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Exercises / }));
  fireEvent.click(screen.getByRole("button", { name: "Idioms" }));
  fireEvent.click(screen.getByRole("button", { name: /^Reverse / }));
  fireEvent.click(screen.getByRole("button", { name: "Save training" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Training name" }), { target: { value: "Reverse idioms" } });
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save training" }));
  await waitFor(() => expect(accounts.get(userId)?.document.trainings).toHaveLength(1));
  const saved = accounts.get(userId)!.document.trainings[0];
  expect(saved.draft).toMatchObject({ family: "idiom", scenarioId: "idiom", modes: ["word-to-definition", "definition-to-word"] });
  fireEvent.click(screen.getByRole("button", { name: "Back to Training" }));
  fireEvent.click((await screen.findAllByRole("button", { name: `Edit ${saved.name}` }))[0]);
  fireEvent.click(screen.getByRole("button", { name: /^Exercises / }));
  expect(screen.getByRole("button", { name: "Idioms" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: /^Reverse / })).toHaveAttribute("aria-pressed", "true");
  await calculateAndStart();
  await waitFor(() => expect(onStart).toHaveBeenCalledWith(saved.draft, saved.name, { trainingId: saved.id }));
});

test("a selected dictionary recipe is saved to the account and launched from the overview", async () => {
  const userId = "saved-dictionary-recipe";
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId={userId} trainingLanguageCode="nl" hasOwnedSession={false}
    dictionaries={[{ value: dictionaryA, label: "Core Dutch" }]} onStart={onStart} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Source / }));
  fireEvent.click(screen.getByRole("button", { name: "Core Dutch" }));
  fireEvent.click(screen.getByRole("button", { name: "Save training" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Training name" }), { target: { value: "Core Dutch practice" } });
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save training" }));
  await waitFor(() => expect(accounts.get(userId)?.document.trainings).toHaveLength(1));
  const saved = accounts.get(userId)!.document.trainings[0];
  expect(saved.draft).toMatchObject({ materialMode: "selected-dictionaries", dictionaryIds: [dictionaryA] });
  fireEvent.click(screen.getByRole("button", { name: "Back to Training" }));
  await calculateAndStart();
  await waitFor(() => expect(onStart).toHaveBeenCalledWith(saved.draft, saved.name, { trainingId: saved.id }));
});

test("approved overview launches the account main training rather than the current default", async () => {
 const savedDraft={...initialDraft,sessionSize:5,newReviewRatio:4};
 accounts.set("overview-main",{revision:1,document:{schemaVersion:1,mainTrainingId:"main",trainings:[{id:"main",name:"My five words",languageCode:"nl",draft:savedDraft}]}});
 const onStart=vi.fn();
 render(<TrainingTodaySetup {...baseProps} userId="overview-main" trainingLanguageCode="nl" hasOwnedSession={false} onStart={onStart}/>);
 await screen.findByRole("heading",{name:"My five words",level:2});
 await calculateAndStart();
 await waitFor(()=>expect(onStart).toHaveBeenCalledWith(savedDraft, "My five words",{trainingId:"main"}));
});

test("approved overview waits for the saved language catalog before launching", async()=>{
 const savedDraft={...initialDraft,listValue:"english-list",sessionSize:5};
 accounts.set("multilingual",{revision:1,document:{schemaVersion:1,mainTrainingId:"english",trainings:[{id:"english",name:"English words",languageCode:"en",draft:savedDraft}]}});
 const onStart=vi.fn(),onTrainingLanguageChange=vi.fn();
 const props={...baseProps,userId:"multilingual",trainingLanguageCode:"nl",hasOwnedSession:false,onStart,onTrainingLanguageChange,trainingLanguageOptions:[{value:"nl",label:"Dutch"},{value:"en",label:"English"}]};
 const view=render(<TrainingTodaySetup {...props}/>);
 await screen.findByRole("heading",{name:"English words",level:2});
 await calculateAndStart();
 expect(onTrainingLanguageChange).toHaveBeenCalledWith("en");expect(onStart).not.toHaveBeenCalled();
 view.rerender(<TrainingTodaySetup {...props} trainingLanguageCode="en" trainingLanguageLoading lists={[]}/>);
 expect(onStart).not.toHaveBeenCalled();
 view.rerender(<TrainingTodaySetup {...props} trainingLanguageCode="en" lists={[{value:"english-list",label:"English source"}]}/>);
 await waitFor(()=>expect(onStart).toHaveBeenCalledWith(savedDraft, "English words",{trainingId:"english"}));
});

test("choosing a language highlights its saved training while the account main remains available", async () => {
  const nl = { id: "dutch", name: "Dutch starter", languageCode: "nl", draft: initialDraft };
  const en = { id: "english", name: "English starter", languageCode: "en", draft: initialDraft };
  accounts.set("chosen-language", { revision: 1, document: { schemaVersion: 1, mainTrainingId: nl.id, trainings: [nl, en] } });
  const props = { ...baseProps, userId: "chosen-language", hasOwnedSession: false,
    trainingLanguageOptions: [{ value: "nl", label: "Dutch" }, { value: "en", label: "English" }] };
  const view = render(<TrainingTodaySetup {...props} trainingLanguageCode="nl" />);
  await screen.findByRole("heading", { name: nl.name, level: 2 });
  view.rerender(<TrainingTodaySetup {...props} trainingLanguageCode="en" chosenTrainingLanguage="en" />);
  expect(screen.getByRole("heading", { name: en.name, level: 2 })).toBeVisible();
  expect(screen.getByRole("button", { name: nl.name })).toBeVisible();
  view.unmount();
  render(<TrainingTodaySetup {...props} trainingLanguageCode="en" />);
  await screen.findByRole("heading", { name: en.name, level: 2 });
  await calculateAndStart();
  await waitFor(() => expect(props.onStart).toHaveBeenCalledWith(en.draft, en.name, { trainingId: en.id }));
 });

test("an unconfigured language offers a source and waits to show availability", async () => {
  const props = { ...baseProps, userId:"no-source", hasOwnedSession:false, trainingLanguageCode:"nl",
    onTrainingLanguageChange:vi.fn(), trainingLanguageOptions:[{value:"nl",label:"Dutch"},{value:"fr",label:"French"}] };
  const view = render(<TrainingTodaySetup {...props}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Create training"}));
  fireEvent.click(screen.getByRole("button",{name:"French"}));
  view.rerender(<TrainingTodaySetup {...props} trainingLanguageCode="fr" lists={[]} dictionaries={[{value:"fr-test",label:"Dilum Français"}]}/>);
  expect(await screen.findByText("Choose a dictionary or collection")).toBeVisible();
  expect(screen.queryByText("Updating card counts…")).toBeNull();
  expect(screen.getByRole("button",{name:"Start training"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Dilum Français"}));
  await waitFor(()=>expect(screen.getByRole("button",{name:"Start training"})).toBeEnabled());
});

test("changing builder language waits for its catalog and launches only English material", async () => {
  const onStart = vi.fn(), onTrainingLanguageChange = vi.fn();
  const props = { ...baseProps, userId: "builder-language", trainingLanguageCode: "nl", hasOwnedSession: false,
    onStart, onTrainingLanguageChange, trainingLanguageOptions: [{ value: "nl", label: "Dutch" }, { value: "en", label: "English" }] };
  const view = render(<TrainingTodaySetup {...props} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Source/ }));
  const previousSource = screen.getByRole("button", { name: "NT2 2000" });
  fireEvent.click(screen.getByRole("button", { name: "English" }));
  expect(onTrainingLanguageChange).toHaveBeenCalledWith("en");
  view.rerender(<TrainingTodaySetup {...props} trainingLanguageCode="en" trainingLanguageLoading lists={[]} initialDraft={{ ...initialDraft, listValue: "user:english" }} />);
  expect(previousSource).toBeVisible();
  expect(previousSource).toBeDisabled();
  expect(screen.getByRole("button", { name: "Source NT2 2000" })).toBeVisible();
  expect(screen.queryByText("Selected material is unavailable. Choose another before starting.")).toBeNull();
  expect(screen.getByRole("button", { name: "Start training" })).toBeDisabled();
  const loading = await screen.findByRole("status");
  expect(loading).toHaveAccessibleName(/loading/i);
  expect(loading).toHaveTextContent("");
  expect(screen.getAllByRole("status")).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Save training" })).toBeDisabled();
  expect(onStart).not.toHaveBeenCalled();
  view.rerender(<TrainingTodaySetup {...props} trainingLanguageCode="en" lists={[{ value: "user:english", label: "English collection" }]} initialDraft={{ ...initialDraft, listValue: "user:english" }} />);
  expect(await screen.findByRole("button", { name: "English collection" })).toBeEnabled();
  expect(previousSource).not.toBeInTheDocument();
  expect(screen.queryByText("Selected material is unavailable. Choose another before starting.")).toBeNull();
  await calculateAndStart();
  expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ listValue: "user:english" }));
});

test("approved overview resumes an owned session independently of edited presets",async()=>{
 const onContinue=vi.fn(),onStart=vi.fn();
 render(<TrainingTodaySetup {...baseProps} userId="owned-overview" trainingLanguageCode="nl" hasOwnedSession ownedSession={{id:"actual-session",completed:3,total:10}} activeSessionLabel="Actual run" onContinue={onContinue} onStart={onStart}/>);
 await screen.findByRole("heading",{name:"Actual run"});
 expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","3");
 expect(screen.getByText("7 cards left")).toBeVisible();
 expect(screen.queryByText("done today")).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"Continue training"}));
 expect(onContinue).toHaveBeenCalledOnce();expect(onStart).not.toHaveBeenCalled();
});

test("approved builder stores a chosen name without repeating the configuration", async()=>{
 render(<TrainingTodaySetup {...baseProps} userId="named-overview" trainingLanguageCode="nl" hasOwnedSession={false}/>);
 await screen.findByRole("button",{name:"Create training"});
 fireEvent.click(screen.getByRole("button",{name:"Create training"}));
 fireEvent.click(screen.getByRole("button",{name:"Save training"}));
 fireEvent.change(screen.getByRole("textbox",{name:"Training name"}),{target:{value:"Five useful words"}});
 fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"Save training"}));
 await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
 await waitFor(()=>expect(accounts.get("named-overview")?.document.trainings[0].name).toBe("Five useful words"));
 expect(screen.queryByText("Saved to your account")).toBeNull();
 expect(accounts.get("named-overview")?.document.trainings[0].name).toBe("Five useful words");
 fireEvent.click(screen.getByRole("button",{name:"Back to Training"}));
 await screen.findByRole("heading",{name:"Five useful words",level:2});
 fireEvent.click(screen.getAllByRole("button",{name:"Edit Five useful words"})[0]);
 await screen.findByRole("button",{name:"Save changes"});
 fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
 expect(screen.getByRole("heading",{name:"Five useful words",level:2})).toBeInTheDocument();
});

test("approved overview discloses unavailable dictionaries without losing saved references", async()=>{
 const savedDraft={...initialDraft,sessionSize:10,materialMode:"selected-dictionaries" as const,dictionaryIds:[dictionaryA,dictionaryLost]};
 accounts.set("partial-overview",{revision:1,document:{schemaVersion:1,mainTrainingId:"partial",trainings:[{id:"partial",name:"Partial source",languageCode:"nl",draft:savedDraft}]}});
 render(<TrainingTodaySetup {...baseProps} userId="partial-overview" trainingLanguageCode="nl" hasOwnedSession={false} dictionaries={[{value:dictionaryA,label:"Available source"}]}/>);
 await screen.findByRole("heading",{name:"Partial source",level:2});
 expect(screen.getByRole("status")).toHaveTextContent("Some selected dictionaries are unavailable");
 expect(screen.getByRole("button",{name:"Start training"})).toBeEnabled();
 expect(accounts.get("partial-overview")?.document.trainings[0].draft.dictionaryIds).toEqual([dictionaryA,dictionaryLost]);
});

test("a queued language switch cannot launch a previous account's training",async()=>{
 const savedDraft={...initialDraft,listValue:"english-list",sessionSize:5};
 accounts.set("old-owner",{revision:1,document:{schemaVersion:1,mainTrainingId:"english",trainings:[{id:"english",name:"Old owner's training",languageCode:"en",draft:savedDraft}]}});
 const onStart=vi.fn(),onTrainingLanguageChange=vi.fn();
 const props={...baseProps,userId:"old-owner",trainingLanguageCode:"nl",hasOwnedSession:false,onStart,onTrainingLanguageChange,trainingLanguageOptions:[{value:"nl",label:"Dutch"},{value:"en",label:"English"}]};
 const view=render(<TrainingTodaySetup {...props}/>);
 await screen.findByRole("heading",{name:"Old owner's training",level:2});
 await calculateAndStart();
 view.rerender(<TrainingTodaySetup {...props} userId="new-owner" trainingLanguageCode="en" lists={[{value:"english-list",label:"English source"}]}/>);
 await screen.findByRole("button",{name:"Create training"});
 expect(onStart).not.toHaveBeenCalled();
 expect(screen.queryByRole("heading",{name:"Old owner's training"})).toBeNull();
});


test("approved builder opens every section collapsed and resets when creating again",async()=>{
 render(<TrainingTodaySetup {...baseProps} userId="builder-sections" trainingLanguageCode="nl" hasOwnedSession={false}/>);
 await screen.findByRole("button",{name:"Create training"});fireEvent.click(screen.getByRole("button",{name:"Create training"}));
 for(const name of ["Source","Exercises","Filters","Session"])expect(screen.getByRole("button",{name:new RegExp(`^${name} `)})).toHaveAttribute("aria-expanded","false");
 expect(screen.queryByRole("button",{name:"Nouns"})).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:/^Filters /}));
 openWordParts();
 expect(screen.getByRole("button",{name:"Nouns"})).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"Back to Training"}));fireEvent.click(screen.getByRole("button",{name:"Create training"}));
 expect(screen.getByRole("button",{name:/^Filters /})).toHaveAttribute("aria-expanded","false");
});

test("approved lexical chips and noun subfilters preserve the canonical launch payload",async()=>{
 const onStart=vi.fn();
 render(<TrainingTodaySetup {...baseProps} userId="builder-lexical" trainingLanguageCode="nl" hasOwnedSession={false} onStart={onStart}/>);
 await screen.findByRole("button",{name:"Create training"});fireEvent.click(screen.getByRole("button",{name:"Create training"}));fireEvent.click(screen.getByRole("button",{name:/^Filters /}));
 openWordParts();
 fireEvent.click(screen.getByRole("button",{name:"Verbs"}));fireEvent.click(screen.getByRole("button",{name:"Noun subfilters"}));
 fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem",{name:"de"}));expect(screen.queryByRole("menu")).toBeNull();
 await calculateAndStart();
 expect(onStart).toHaveBeenCalledWith(expect.objectContaining({partOfSpeech:["ww","zn"],nounArticles:["de"]}));
});

test("approved source picker selects dictionaries on the same screen",async()=>{
 const onStart=vi.fn();
 render(<TrainingTodaySetup {...baseProps} userId="builder-source" trainingLanguageCode="nl" hasOwnedSession={false} dictionaries={[{value:dictionaryA,label:"Dictionary A"}]} onStart={onStart}/>);
 await screen.findByRole("button",{name:"Create training"});fireEvent.click(screen.getByRole("button",{name:"Create training"}));fireEvent.click(screen.getByRole("button",{name:/^Source /}));
 fireEvent.click(screen.getByRole("button",{name:"Dictionary A"}));await calculateAndStart();
 expect(onStart).toHaveBeenCalledWith(expect.objectContaining({materialMode:"selected-dictionaries",dictionaryIds:[dictionaryA]}));
});


test("a Statistics material opens the builder in its language without starting a run",async()=>{
 const onStart=vi.fn(),onTrainingLanguageChange=vi.fn(),onMaterialIntentConsumed=vi.fn();
 const intent={key:1,userId:"stats-intent",languageCode:"en",material:{materialMode:"selected-dictionaries" as const,dictionaryIds:[dictionaryA]}};
 const props={...baseProps,userId:"stats-intent",trainingLanguageCode:"nl",hasOwnedSession:false,onStart,onTrainingLanguageChange,onMaterialIntentConsumed,
  trainingLanguageOptions:[{value:"nl",label:"Dutch"},{value:"en",label:"English"}],dictionaries:[{value:dictionaryA,label:"Dictionary A"}]};
 const view=render(<TrainingTodaySetup {...props} materialIntent={intent}/>);
 await waitFor(()=>expect(onTrainingLanguageChange).toHaveBeenCalledWith("en"));
 expect(onMaterialIntentConsumed).not.toHaveBeenCalled();
 view.rerender(<TrainingTodaySetup {...props} trainingLanguageCode="en" materialIntent={intent}/>);
 await waitFor(()=>expect(onMaterialIntentConsumed).toHaveBeenCalledOnce());
 await screen.findByRole("button",{name:"Start training"});
 expect(onStart).not.toHaveBeenCalled();
 await calculateAndStart();
 expect(onStart).toHaveBeenCalledWith(expect.objectContaining({materialMode:"selected-dictionaries",dictionaryIds:[dictionaryA]}));
});

test("a Statistics material for another account is ignored",async()=>{
 const onStart=vi.fn(),onMaterialIntentConsumed=vi.fn(),onTrainingLanguageChange=vi.fn();
 render(<TrainingTodaySetup {...baseProps} userId="stats-owner" trainingLanguageCode="nl" hasOwnedSession={false} onStart={onStart} onTrainingLanguageChange={onTrainingLanguageChange}
  onMaterialIntentConsumed={onMaterialIntentConsumed} materialIntent={{key:2,userId:"someone-else",languageCode:"nl",material:{materialMode:"all-dictionaries"}}}/>);
 await waitFor(()=>expect(onMaterialIntentConsumed).toHaveBeenCalledOnce());
 await screen.findByRole("button",{name:"Create training"});
 expect(onStart).not.toHaveBeenCalled();expect(onTrainingLanguageChange).not.toHaveBeenCalled();
});

test("switching accounts discards an open builder draft", async () => {
   const onStart = vi.fn();
  const props = { ...baseProps, trainingLanguageCode: "nl", hasOwnedSession: false, onStart };
  const view = render(<TrainingTodaySetup {...props} userId="previous-builder-owner" />);
  await screen.findByRole("button", { name: "Create training" });
  fireEvent.click(screen.getByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Filters / }));
  openWordParts();
  fireEvent.click(screen.getByRole("button", { name: "Verbs" }));
  view.rerender(<TrainingTodaySetup {...props} userId="next-builder-owner" />);
  await screen.findByRole("button", { name: "Create training" });
  expect(screen.queryByRole("heading", { name: "Build training" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Create training" }));
  await calculateAndStart();
  expect(onStart).toHaveBeenCalledOnce();
  expect(onStart.mock.calls[0][0].partOfSpeech).toEqual(baseProps.initialDraft.partOfSpeech);
  expect(accounts.get("next-builder-owner")).toBeUndefined();
});

test("paused material blocks fresh runs while an owned session still resumes", async () => {
   const { AccountMaterialProvider } = await import("@/components/practice/material/AccountMaterialProvider");
  const onContinue = vi.fn(), onStart = vi.fn(), onTrainingLanguageChange = vi.fn();
  const repository = {
    load: async () => ({ revision: 1, document: { schemaVersion: 1 as const, learningLanguages: [{code:"nl",paused:true},{code:"en",paused:false}], disabledDictionaryIds: [dictionaryA] } }),
    save: vi.fn(),
    languages: async () => ["nl", "en"].map(code => ({code,label:code,dictionaryCount:1,curatedListCount:1,userListCount:0,hasTrainingEligibleLists:true})),
  };
  render(<AccountMaterialProvider userId="paused-run" repository={repository}>
    <TrainingTodaySetup {...baseProps} userId="paused-run" trainingLanguageCode="nl" trainingLanguageOptions={[{value:"nl",label:"Dutch"},{value:"en",label:"English"}]} dictionaries={[{value:dictionaryA,label:"Dictionary A"}]} hasOwnedSession ownedSession={{id:"old-run",completed:3,total:10}} activeSessionLabel="Old run" onContinue={onContinue} onStart={onStart} onTrainingLanguageChange={onTrainingLanguageChange}/>
  </AccountMaterialProvider>);
  const continueButton = await screen.findByRole("button",{name:"Continue training"});
  expect(continueButton).toBeEnabled();
  fireEvent.click(continueButton);
  expect(onContinue).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button",{name:"Create training"}));
  expect(screen.queryByRole("button",{name:"Dutch"})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"English"}));
  expect(onTrainingLanguageChange).toHaveBeenCalledWith("en");
  expect(onStart).not.toHaveBeenCalled();
});

test("a disabled dictionary is omitted from source choices without modifying the saved setup", async () => {
   const { AccountMaterialProvider } = await import("@/components/practice/material/AccountMaterialProvider");
  const saved = { id:"saved-disabled",name:"Saved disabled source",languageCode:"nl",draft:{...initialDraft,sessionSize:10,materialMode:"selected-dictionaries" as const,dictionaryIds:[dictionaryA]} };
  accounts.set("disabled-source", {revision:0,document:{schemaVersion:1,mainTrainingId:saved.id,trainings:[saved]}});
  const onStart = vi.fn();
  const repository = {
    load: async () => ({revision:1,document:{schemaVersion:1 as const,learningLanguages:[],disabledDictionaryIds:[dictionaryA]}}),
    save: vi.fn(),
    languages: async () => [{code:"nl",label:"Dutch",dictionaryCount:2,curatedListCount:1,userListCount:0,hasTrainingEligibleLists:true}],
  };
  render(<AccountMaterialProvider userId="disabled-source" repository={repository}>
    <TrainingTodaySetup {...baseProps} userId="disabled-source" trainingLanguageCode="nl" hasOwnedSession={false} dictionaries={[{value:dictionaryA,label:"Dictionary A"},{value:dictionaryB,label:"Dictionary B"}]} onStart={onStart}/>
  </AccountMaterialProvider>);
  await screen.findByRole("heading",{name:"Saved disabled source",level:2});
  expect(screen.getByRole("button",{name:"Start training"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Create training"}));
  fireEvent.click(screen.getByRole("button",{name:/^Source /}));
  expect(screen.queryByRole("button",{name:"Dictionary A"})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Dictionary B"}));
  await calculateAndStart();
  expect(onStart).toHaveBeenCalledWith(expect.objectContaining({dictionaryIds:[dictionaryB]}));
  expect(accounts.get("disabled-source")?.document.trainings.find(item=>item.id===saved.id)).toEqual(saved);
});

test("disabled dictionary hides its curated collection in a new training but keeps mixed collections", async () => {
  const { AccountMaterialProvider } = await import("@/components/practice/material/AccountMaterialProvider");
  enabledCuratedIds.mockResolvedValueOnce(["mixed"]);
  const repository = {
    load: async () => ({revision:1,document:{schemaVersion:1 as const,learningLanguages:[],disabledDictionaryIds:[dictionaryA]}}),
    save: vi.fn(),
    languages: async () => [{code:"nl",label:"Dutch",dictionaryCount:2,curatedListCount:2,userListCount:0,hasTrainingEligibleLists:true}],
  };
  render(<AccountMaterialProvider userId="disabled-collection" repository={repository}>
    <TrainingTodaySetup {...baseProps} userId="disabled-collection" trainingLanguageCode="nl" hasOwnedSession={false}
      lists={[{value:"curated:hidden",label:"Disabled source collection"},{value:"curated:mixed",label:"Mixed collection"}]}
      dictionaries={[{value:dictionaryA,label:"Dictionary A"},{value:dictionaryB,label:"Dictionary B"}]} />
  </AccountMaterialProvider>);
  fireEvent.click(await screen.findByRole("button",{name:"Create training"}));
  await waitFor(() => expect(enabledCuratedIds).toHaveBeenCalledWith("nl"));
  const source = await screen.findByRole("button",{name:/^Source /});
  if (source.getAttribute("aria-expanded") !== "true") fireEvent.click(source);
  expect(screen.queryByRole("button",{name:"Disabled source collection"})).not.toBeInTheDocument();
  expect(await screen.findByRole("button",{name:"Mixed collection"})).toBeInTheDocument();
});

test.each([
  { tier: "Free", allowed: ["nt2"] },
  { tier: "Free with the Pick as its starter", allowed: ["demo"] },
  { tier: "Premium", allowed: ["nt2", "demo"] },
  { tier: "Premium with the dictionary disabled", allowed: [] },
])("editorial Library handoff on $tier follows the enabled curated IDs, without starting or substituting a starter", async ({ allowed }) => {
  const { AccountMaterialProvider } = await import("@/components/practice/material/AccountMaterialProvider");
  let resolve!: (ids: string[]) => void;
  enabledCuratedIds.mockReturnValueOnce(new Promise(done => {resolve = done;}));
  const repository = {
    load: async () => ({revision: 1, document: {schemaVersion: 1 as const, learningLanguages: [], disabledDictionaryIds: []}}),
    save: vi.fn(),
    languages: async () => [{code: "nl", label: "Dutch", dictionaryCount: 1, curatedListCount: 2, userListCount: 0, hasTrainingEligibleLists: true}],
  };
  const onStart = vi.fn();
  const selection = librarySelectionToTraining({
    languageCode: "nl", collection: {type: "curated", id: "demo"}, query: "fiets", filters: EMPTY_LIBRARY_ENTRY_FILTERS,
  });
  render(<AccountMaterialProvider userId="catalog-reader" repository={repository}>
    <TrainingTodaySetup {...baseProps} userId="catalog-reader" trainingLanguageCode="nl"
      lists={[...baseProps.lists, {value: "curated:demo", label: "Demo 01"}]} onStart={onStart}
      materialIntent={{key: 1, userId: "catalog-reader", ...selection}}/>
  </AccountMaterialProvider>);
  await waitFor(() => expect(enabledCuratedIds).toHaveBeenCalledOnce());
  expect(screen.queryByText("Choose a dictionary or collection")).toBeNull();
  expect(screen.queryByText("Selected material is unavailable. Choose another before starting.")).toBeNull();
  expect(onStart).not.toHaveBeenCalled();
  await act(async () => resolve(allowed));
  await waitFor(() => expect(availabilityRequests.mock.calls.at(-1)?.[0]).toMatchObject({
    enabled: allowed.includes("demo"),
    recipe: {draft: selection.material},
  }));
  expect(screen.getByRole("heading", {name: "Demo 01"})).toBeVisible();
  const launch = await screen.findByRole("button", {name: "Start training"});
  expect(onStart).not.toHaveBeenCalled();
  expect(repository.save).not.toHaveBeenCalled();
  if (!allowed.includes("demo")) {
    expect(launch).toBeDisabled();
    expect(screen.queryByText("Choose a dictionary or collection")).toBeNull();
    expect(screen.getByText("Selected material is unavailable. Choose another before starting.")).toBeVisible();
    expect(screen.queryByRole("button", {name: "Demo 01"})).not.toBeInTheDocument();
    fireEvent.click(launch);
    expect(onStart).not.toHaveBeenCalled();
    if (allowed.includes("nt2")) {
      fireEvent.click(screen.getByRole("button", {name:"NT2 2000"}));
      await waitFor(() => expect(launch).toBeEnabled());
      fireEvent.click(launch);
      await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
      expect(onStart.mock.calls[0][0]).toMatchObject({listValue:"curated:nt2", librarySelection:{query:"fiets"}});
    }
    return;
  }
  expect(launch).toBeEnabled();
  fireEvent.click(launch);
  await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
  expect(onStart.mock.calls[0][0]).toMatchObject(selection.material);
});

test("material preference load failure blocks fresh launches but leaves resume available", async () => {
   const { AccountMaterialProvider } = await import("@/components/practice/material/AccountMaterialProvider");
  const onContinue = vi.fn(), onStart = vi.fn();
  const repository = {load:vi.fn().mockRejectedValue(new Error("offline")),save:vi.fn(),languages:async()=>[]};
  render(<AccountMaterialProvider userId="material-offline" repository={repository}>
    <TrainingTodaySetup {...baseProps} userId="material-offline" trainingLanguageCode="nl" hasOwnedSession ownedSession={{id:"owned-offline",completed:3,total:10}} onContinue={onContinue} onStart={onStart}/>
  </AccountMaterialProvider>);
  await screen.findByText("Material preferences could not be loaded.");
  fireEvent.click(screen.getByRole("button",{name:"Continue training"}));
  expect(onContinue).toHaveBeenCalledOnce();
  expect(onStart).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Retry"}));
  await waitFor(()=>expect(repository.load).toHaveBeenCalledTimes(2));
});

test("approved reverse idiom preview names its expression answer", async () => {
   render(<TrainingTodaySetup {...baseProps} userId="builder-idiom-direction" trainingLanguageCode="nl" hasOwnedSession={false}
    scenarios={[...baseProps.scenarios, { value: "idiom", label: "Idioms", modes: ["word-to-definition", "definition-to-word"] }]} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Exercises / }));
  fireEvent.click(screen.getByRole("button", { name: /^Idioms$/ }));
  expect(screen.getByRole("button", { name: /^Reverse Meteen zeggen waar het om gaat\. Met de deur in huis vallen$/ })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Reverse Meaning Words$/ })).not.toBeInTheDocument();
});

test("Source toolbar search follows disclosure visibility and preserves type selection",async()=>{
 const dictionaries=Array.from({length:12},(_,index)=>({value:`dictionary-${index}`,label:`Dictionary ${index}`}));
 render(<TrainingTodaySetup {...baseProps} userId="source-search-header" trainingLanguageCode="nl" hasOwnedSession={false} dictionaries={dictionaries}/>);
 fireEvent.click(await screen.findByRole("button",{name:"Create training"}));
 const disclosure=screen.getByRole("button",{name:/^Source /});
 expect(screen.queryByRole("button",{name:"Search sources"})).toBeNull();
 expect(disclosure).toHaveAttribute("aria-expanded","false");
 expect(screen.queryByRole("group",{name:"Source type"})).toBeNull();
 fireEvent.click(disclosure);
 const search=screen.getByRole("button",{name:"Search sources"});
 expect(document.getElementById(disclosure.getAttribute("aria-controls")!)).toContainElement(search);
 expect(screen.getByRole("group",{name:"Source type"})).toBeInTheDocument();
 expect(screen.queryByRole("textbox",{name:"Search sources"})).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"Collections"}));
 expect(screen.queryByRole("button",{name:"Dictionary 0"})).toBeNull();
 expect(screen.getByRole("button",{name:"NT2 2000"})).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"Dictionaries"}));
 fireEvent.click(search);
 expect(screen.getByRole("textbox",{name:"Search sources"})).toHaveFocus();
 fireEvent.change(screen.getByRole("textbox",{name:"Search sources"}),{target:{value:"Dictionary 5"}});
 expect(screen.queryByRole("button",{name:"Dictionary 0"})).toBeNull();
 fireEvent.click(disclosure);
 expect(search).toHaveAttribute("aria-expanded","false");
 expect(screen.queryByRole("button",{name:"Search sources"})).toBeNull();
 fireEvent.click(disclosure);
 expect(screen.queryByRole("textbox",{name:"Search sources"})).toBeNull();
 fireEvent.click(search);
 expect(disclosure).toHaveAttribute("aria-expanded","true");
 expect(screen.getByRole("textbox",{name:"Search sources"})).toHaveValue("");
 expect(screen.getByRole("button",{name:"Dictionary 0"})).toBeInTheDocument();
 expect(screen.getByRole("button",{name:"Dictionaries"})).toHaveAttribute("aria-pressed","true");
});

test("hidden word activity controls preserve a saved scoped recipe through update and start",async()=>{
 const saved={id:"scoped-recipe",name:"Scoped practice",draft:{...initialDraft,sessionSize:10,dateWindow:"daysAgo" as const,daysAgo:4,sourceValue:"source:video-1"}};
 seedAccount("activity-preserved",[saved]);
 const onStart=vi.fn();
 render(<TrainingTodaySetup {...baseProps} userId="activity-preserved" trainingLanguageCode="nl" hasOwnedSession={false} onStart={onStart}/>);
 fireEvent.click((await screen.findAllByRole("button",{name:"Edit Scoped practice"}))[0]);
 expect(screen.getByText(/Saved word activity filters still apply: Dutch lesson 1/)).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:/^Filters /}));
 expect(screen.queryByText("Word activity")).not.toBeInTheDocument();
 expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"Training name"}));
 fireEvent.change(screen.getByRole("textbox",{name:"Training name"}),{target:{value:"Renamed scoped practice"}});
 fireEvent.blur(screen.getByRole("textbox",{name:"Training name"}));
 fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
 await waitFor(()=>expect(accounts.get("activity-preserved")?.document.trainings[0].name).toBe("Renamed scoped practice"));
 expect(accounts.get("activity-preserved")!.document.trainings[0].draft).toEqual(saved.draft);
 await calculateAndStart();
 expect(onStart).toHaveBeenCalledWith(saved.draft,"Renamed scoped practice",{trainingId:saved.id});
});

test.each(["preparing", "loading"] as const)("startup readiness waits through %s before exposing the overview", async status => {
   const ready = vi.fn();
  const {rerender} = render(<TrainingTodaySetup {...baseProps} userId="startup-a" status={status} onStartupReady={ready} />);
  expect(ready).not.toHaveBeenCalled();
  rerender(<TrainingTodaySetup {...baseProps} userId="startup-a" onStartupReady={ready} />);
  await waitFor(() => expect(ready).toHaveBeenCalledOnce());
});
test("an actionable startup error releases the startup presentation", () => {
  const ready = vi.fn();
  render(<TrainingTodaySetup {...baseProps} status="error" onStartupReady={ready} />);
  expect(ready).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", {name: "Try again"})).toBeVisible();
});

test("empty-state recovery opens the builder with the selected word filter intact", async () => {
  render(<TrainingTodaySetup {...baseProps} status="empty" initialDraft={{ ...initialDraft, partOfSpeech: ["ww"] }} />);
  fireEvent.click(screen.getByRole("button", { name: "Adjust filters" }));
  fireEvent.click(screen.getByRole("button", { name: /^Filters / }));
  openWordParts();
  expect(screen.getByRole("button", { name: "Verbs" })).toHaveAttribute("aria-pressed", "true");
});


test.each(["Words", "Translation"] as const)("selecting %s keeps the current draft's word directions", async (exercise) => {
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId="word-directions" trainingLanguageCode="nl"
    translationTargetLanguageCode="ru" hasOwnedSession={false} onStart={onStart} />);
  const choose = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  choose(/^Exercises /);
  choose(/^Reverse /);
  choose(exercise);
  if (exercise === "Translation") choose("Words");
  expect(screen.getByRole("button", { name: /^Reverse / })).toHaveAttribute("aria-pressed", "true");
  await calculateAndStart();
  expect(onStart).toHaveBeenCalledWith(expect.objectContaining({
    modes: ["word-to-definition", "definition-to-word"],
  }));
});

test("word directions do not leak from an abandoned draft into a saved Translation", async () => {
  const userId = "translation-draft-isolation";
  const saved = { ...initialDraft, family: "word-in-context", modes: ["definition-to-word"], sessionSize: 10 };
  seedAccount(userId, [{ id: "translation", name: "Context session", draft: saved }]);
  render(<TrainingTodaySetup {...baseProps} userId={userId} trainingLanguageCode="nl"
    translationTargetLanguageCode="ru" hasOwnedSession={false} />);
  const choose = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  choose(/^Exercises /);
  choose(/^Reverse /);
  choose(/^Direct /);
  choose("Translation");
  choose("Back to Training");
  const confirmation = screen.getByRole("dialog", { name: "Discard unsaved changes?" });
  fireEvent.click(within(confirmation).getByRole("button", { name: "Discard" }));
  fireEvent.click((await screen.findAllByRole("button", { name: "Edit Context session" }))[0]);
  fireEvent.click(await screen.findByRole("button", { name: /^Exercises / }));
  choose("Words");
  expect(screen.getByRole("button", { name: /^Direct / })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: /^Reverse / })).toHaveAttribute("aria-pressed", "false");
  expect(accounts.get(userId)?.document.trainings[0].draft).toEqual(saved);
}, 10_000);

test("approved Translation is a single contextual reverse choice with a keyword answer", async () => {
 const onStart = vi.fn();
 render(<TrainingTodaySetup {...baseProps} onStart={onStart} userId="translation-choice" trainingLanguageCode="nl" translationTargetLanguageCode="ru" hasOwnedSession={false}
 scenarios={[...baseProps.scenarios,{value:"sentences",label:"Example sentences",modes:["word-to-definition"]}]} />);
 fireEvent.click(await screen.findByRole("button", {name:"Create training"}));
 fireEvent.click(screen.getByRole("button", {name:/^Exercises /}));
 expect(screen.getAllByRole("button", {name:"Translation"})).toHaveLength(1);
 expect(screen.queryByText("Word in context")).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole("button", {name:"Translation"}));
 expect(screen.getByText("Example translation → word")).toBeInTheDocument();
 expect(screen.getByText("Я езжу на работу на велосипеде.")).toBeInTheDocument();
 expect(screen.getByText("de fiets")).toBeInTheDocument();
 expect(screen.queryByRole("button", {name:/^Example translation → word/})).not.toBeInTheDocument();
 await calculateAndStart();
 await waitFor(()=>expect(onStart).toHaveBeenCalledWith(expect.objectContaining({family:"word-in-context",modes:["definition-to-word"]})));
});

test("paused sentence recipe stays editable and never silently becomes a context session", async () => {
 const saved={...initialDraft,family:"sentence" as const,scenarioId:"sentences",sessionSize:10};
 seedAccount("paused-sentence",[{id:"old-sentence",name:"Old sentence practice",draft:saved}]);
 const onStart=vi.fn();
 render(<TrainingTodaySetup {...baseProps} onStart={onStart} userId="paused-sentence" trainingLanguageCode="nl" hasOwnedSession={false}
 scenarios={[...baseProps.scenarios,{value:"sentences",label:"Example sentences",modes:["word-to-definition"]}]} />);
 expect(await screen.findByRole("button",{name:"Load Old sentence practice"})).toBeEnabled();
 expect(screen.getByRole("button",{name:"Start training"})).toBeDisabled();
 fireEvent.click(screen.getAllByRole("button",{name:"Edit Old sentence practice"})[0]);
 expect(screen.getByRole("button",{name:"Choose a training goal"})).toBeDisabled();
 fireEvent.click(screen.getByRole("button",{name:/^Exercises /}));
 expect(screen.getByText(/Sentence translation is paused/)).toBeInTheDocument();
 expect(accounts.get("paused-sentence")?.document.trainings[0].draft).toEqual(saved);
 expect(onStart).not.toHaveBeenCalled();
});

test("contextual Translation saves and restores its exact reverse recipe after remount", async()=>{
 const onStart=vi.fn();
 const props={...baseProps,onStart,userId:"context-save-restore",trainingLanguageCode:"nl",translationTargetLanguageCode:"ru",hasOwnedSession:false};
 const view=render(<TrainingTodaySetup {...props}/>);
 fireEvent.click(await screen.findByRole("button",{name:"Create training"}));
 fireEvent.click(screen.getByRole("button",{name:/^Exercises /}));
 fireEvent.click(screen.getByRole("button",{name:"Translation"}));
 fireEvent.click(screen.getByRole("button",{name:"Save training"}));
 fireEvent.change(screen.getByRole("textbox",{name:"Training name"}),{target:{value:"Context practice"}});
 fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"Save training"}));
 await waitFor(()=>expect(accounts.get(props.userId)?.document.trainings).toHaveLength(1));
 const saved=structuredClone(accounts.get(props.userId)!.document.trainings[0]);
 expect(saved.draft).toMatchObject({family:"word-in-context",scenarioId:"understanding",modes:["definition-to-word"]});
 view.unmount();render(<TrainingTodaySetup {...props}/>);
 fireEvent.click((await screen.findAllByRole("button",{name:`Edit ${saved.name}`}))[0]);
 fireEvent.click(screen.getByRole("button",{name:/^Exercises /}));
 expect(screen.getByRole("button",{name:"Translation"})).toHaveAttribute("aria-pressed","true");
 expect(screen.getByText("Example translation → word")).toBeInTheDocument();
 expect(accounts.get(props.userId)!.document.trainings[0]).toEqual(saved);
 await calculateAndStart();
 await waitFor(()=>expect(onStart).toHaveBeenCalledWith(saved.draft, "Context practice", {trainingId:saved.id}));
});


test("saved recipe Load selects without launching, then hero Start launches the chosen recipe", async()=>{
 const a={id:"load-a",name:"First",draft:{...initialDraft,sessionSize:5 as const}},b={id:"load-b",name:"Second",draft:{...initialDraft,sessionSize:10 as const}};
 seedAccount("load-owner",[a,b]);
 const onStart=vi.fn(),onLoadTraining=vi.fn();
 render(<TrainingTodaySetup {...baseProps} userId="load-owner" trainingLanguageCode="nl" hasOwnedSession={false} onStart={onStart} onLoadTraining={onLoadTraining}/>);
 fireEvent.click(await screen.findByRole("button",{name:"Load Second"}));
 await waitFor(()=>expect(onLoadTraining).toHaveBeenCalledWith(expect.objectContaining({id:b.id})));
 expect(onStart).not.toHaveBeenCalled();
 expect(screen.getByRole("heading",{name:"Second",level:2})).toBeInTheDocument();
 expect(screen.getByRole("heading",{name:"First",level:3})).toBeInTheDocument();
 expect(screen.getByRole("heading",{name:"Second",level:3})).toBeInTheDocument();
 await calculateAndStart();
 await waitFor(()=>expect(onStart).toHaveBeenCalledWith(b.draft,b.name,{trainingId:b.id}));
});

test("Update renames the same saved identity while Save as creates a separate recipe", async()=>{
 seedAccount("rename-owner",[{id:"original-id",name:"Original",draft:initialDraft}]);
 render(<TrainingTodaySetup {...baseProps} userId="rename-owner" trainingLanguageCode="nl" hasOwnedSession={false}/>);
 fireEvent.click((await screen.findAllByRole("button",{name:"Edit Original"}))[0]);
 fireEvent.click(screen.getByRole("button",{name:"Training name"}));
 fireEvent.change(screen.getByRole("textbox",{name:"Training name"}),{target:{value:"Renamed"}});
 fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
 await waitFor(()=>expect(accounts.get("rename-owner")?.document.trainings).toMatchObject([{id:"original-id",name:"Renamed"}]));
 expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
 fireEvent.click(screen.getByLabelText("Save as…"));
 fireEvent.click(screen.getByRole("button",{name:"Save as…"}));
 const dialog=screen.getByRole("dialog");
 fireEvent.change(within(dialog).getByLabelText("Training name"),{target:{value:"Copy"}});
 fireEvent.click(within(dialog).getByRole("button",{name:"Save as…"}));
 await waitFor(()=>expect(accounts.get("rename-owner")?.document.trainings).toHaveLength(2));
 const recipes=accounts.get("rename-owner")!.document.trainings;
 expect(recipes.find(item=>item.id==="original-id")?.name).toBe("Renamed");
 expect(recipes.find(item=>item.name==="Copy")?.id).not.toBe("original-id");
});


test("failed startup retry keeps one branded waiting surface until ready", async () => {
  const retry = vi.fn();
  const view = render(<TrainingTodaySetup {...baseProps} userId="retry-surface" status="error" onRetry={retry} />);
  expect(screen.getByTestId("startup-logo-screen")).toBeVisible();
  expect(screen.getByRole("alert")).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name: "Try again"}));
  expect(retry).toHaveBeenCalledOnce();
  for (const status of ["preparing", "loading"] as const) {
    view.rerender(<TrainingTodaySetup {...baseProps} userId="retry-surface" status={status} onRetry={retry} />);
    expect(screen.getByTestId("startup-logo-screen")).toBeVisible();
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(document.querySelectorAll(".startup-dots i")).toHaveLength(3);
    expect(screen.queryByTestId("training-loading-indicator")).not.toBeInTheDocument();
    expect(screen.getByRole("heading")).toHaveClass("sr-only");
    expect(screen.queryByRole("button", {name: "Try again"})).not.toBeInTheDocument();
  }
  view.rerender(<TrainingTodaySetup {...baseProps} userId="retry-surface" />);
  await screen.findByRole("button", {name: "Create training"});
  expect(screen.queryByTestId("startup-logo-screen")).not.toBeInTheDocument();
});


test("Change mix opens Session, preserves saved settings until explicit save, and starts corrected recipe",async()=>{
 Object.assign(availabilityCounts,{dueToday:0,totalReviews:0,newCards:109});
 const reviewDraft={...initialDraft,cardFilter:"review" as const,sessionSize:"all-due-today" as const};
 seedAccount("empty-review",[{id:"empty",name:"Practice",draft:reviewDraft}]);
 const onStart=vi.fn(async()=>true);
 render(<TrainingTodaySetup {...baseProps} userId="empty-review" trainingLanguageCode="nl" onStart={onStart}/>);
 fireEvent.click(await screen.findByRole("button",{name:"Change mix"}));
 await screen.findByRole("heading",{name:"Session builder"});
 expect(screen.getByRole("button",{name:/^Session /})).toHaveAttribute("aria-expanded","true");
 expect(screen.getByRole("slider",{name:"Session size"})).toHaveValue("8");
 expect(screen.queryByLabelText("Available cards")).toBeNull();
 expect(availabilityRequests).toHaveBeenLastCalledWith(expect.objectContaining({enabled:true}));
 expect(screen.getByRole("button",{name:"Start training"})).toBeEnabled();
 expect(onStart).not.toHaveBeenCalled();
 expect(accounts.get("empty-review")!.document.trainings[0].draft.cardFilter).toBe("review");
 fireEvent.change(screen.getByRole("slider",{name:"Session size"}),{target:{value:"1"}});
 fireEvent.change(screen.getByRole("slider",{name:"New / review balance"}),{target:{value:"3"}});
 fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
 await waitFor(()=>expect(accounts.get("empty-review")!.document.trainings[0].draft).toMatchObject({sessionSize:10,cardFilter:"both"}));
 fireEvent.click(screen.getByRole("button",{name:"Back to Training"}));
 fireEvent.click(await screen.findByRole("button",{name:"Start training"}));
 await waitFor(()=>expect(onStart).toHaveBeenCalledWith(expect.objectContaining({sessionSize:10,cardFilter:"both"}),"Practice",{trainingId:"empty"}));
});
test("unsaved current setup also opens Session for the new-card restriction",async()=>{
 Object.assign(availabilityCounts,{dueToday:0,totalReviews:0,newCards:9});
 render(<TrainingTodaySetup {...baseProps} initialDraft={{...initialDraft,cardFilter:"review",sessionSize:"all-due-today"}} userId="unsaved-empty" trainingLanguageCode="nl"/>);
 fireEvent.click(await screen.findByRole("button",{name:"Change mix"}));
 expect(await screen.findByRole("button",{name:/^Session /})).toHaveAttribute("aria-expanded","true");
});


test("editing source and session controls requests availability for the current draft",async()=>{
 render(<TrainingTodaySetup {...baseProps} userId="no-live-builder-counts" trainingLanguageCode="nl"/>);
 fireEvent.click(await screen.findByRole("button",{name:"Create training"}));
 availabilityRequests.mockClear();
 fireEvent.click(screen.getByRole("button",{name:/^Session /}));
 fireEvent.change(screen.getByRole("slider",{name:"Session size"}),{target:{value:"2"}});
 fireEvent.change(screen.getByRole("slider",{name:"New / review balance"}),{target:{value:"6"}});
 fireEvent.click(screen.getByRole("button",{name:/^Filters /}));
 openWordParts();
 fireEvent.click(screen.getByRole("button",{name:"Verbs"}));
 expect(availabilityRequests.mock.calls.length).toBeGreaterThan(0);
 expect(availabilityRequests.mock.calls.at(-1)?.[0].enabled).toBe(true);
 expect(screen.queryByLabelText("Available cards")).toBeNull();
});


test.each([0,8])("builder starts its draft directly without implicitly saving (%i due)",async(dueToday)=>{
 availabilityCounts.dueToday=dueToday;const onStart=vi.fn();
 render(<TrainingTodaySetup {...baseProps} userId="direct-draft" trainingLanguageCode="nl" onStart={onStart}/>);
 fireEvent.click(await screen.findByRole("button",{name:"Create training"}));
 fireEvent.click(screen.getByRole("button",{name:/^Session /}));
 fireEvent.change(screen.getByRole("slider",{name:"Session size"}),{target:{value:"6"}});
 fireEvent.click(screen.getByRole("button",{name:"Start training"}));
 expect(onStart).toHaveBeenCalledOnce();expect(onStart.mock.calls[0][0]).toMatchObject({sessionSize:40});
 expect(accounts.get("direct-draft")).toBeUndefined();
 expect(availabilityRequests.mock.calls.at(-1)?.[0]).toMatchObject({enabled:true,recipe:{draft:{sessionSize:40}}});
});

test('an editor catalog failure keeps its retry inside the visible editor',async()=>{
 const visible=vi.fn(),retry=vi.fn();
 render(<TrainingTodaySetup {...baseProps} userId="editor-language-failure" initialView="setup" status="error" onEditorVisibilityChange={visible} onRetry={retry}/>);
 expect(visible).toHaveBeenLastCalledWith(true);
 const message=screen.getByText('Could not load the material for this language.');
 fireEvent.click(within(message).getByRole('button',{name:'Retry'}));expect(retry).toHaveBeenCalledOnce();
 fireEvent.click(screen.getByRole('button',{name:'Back to Training'}));
 await waitFor(()=>expect(visible).toHaveBeenLastCalledWith(false));
});

test('pending starter prevents an unsaved builder start while leaving Save available', async () => {
 const userId='new-pending';const onStart=vi.fn();
 accounts.set(userId,{revision:0,starterStatus:'pending',document:{schemaVersion:1,trainings:[],mainTrainingId:null}});
 render(<TrainingTodaySetup {...baseProps} userId={userId} trainingLanguageCode="nl" initialView="setup" onStart={onStart}/>);
 const start=await screen.findByRole('button',{name:'Start training'});
 await waitFor(()=>expect(start).toBeDisabled());
 expect(screen.getByRole('button',{name:'Save training'})).toBeEnabled();
 fireEvent.click(start);expect(onStart).not.toHaveBeenCalled();
});

test("the builder ignores obsolete collection cutoff metadata", async () => {
  Object.assign(availabilityCounts, { freeMaterialLimited: true, collectionMeaningsOutsideFree: 3, totalMeanings: 0 });
  const onStart = vi.fn();
  const mixed = { value: "user:mixed", label: "My mixed collection" };
  render(<TrainingTodaySetup {...baseProps} userId="free-mixed" trainingLanguageCode="nl" onStart={onStart}
    lists={[mixed]} initialDraft={{...initialDraft, listValue: mixed.value}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  expect(screen.queryByText(/meanings will be skipped/)).toBeNull();
  const start = screen.getByRole("button", { name: "Start training" });
  expect(start).toBeEnabled();
  fireEvent.click(start);
  expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ listValue: mixed.value }));
});

test("the builder starts directly when an existing run is paused", async () => {
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId="paused-builder-replacement" trainingLanguageCode="nl"
    hasOwnedSession ownedSession={{id:"paused-session",completed:3,total:10}}
    activeSessionLabel="Paused recipe" onStart={onStart}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Create training"}));
  await calculateAndStart();
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
});

test('curated material failure remains retryable while another catalog is loading and preserves Library intent', async () => {
  const { AccountMaterialProvider } = await import('@/components/practice/material/AccountMaterialProvider');
  enabledCuratedIds.mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(new Error('timeout again')).mockResolvedValueOnce(['nt2', 'demo']);
  const repository = {
    load: vi.fn(async () => ({revision:1,document:{schemaVersion:1 as const,learningLanguages:[],disabledDictionaryIds:[]}})),
    save: vi.fn(),
    languages: vi.fn(async () => [{code:'nl',label:'Dutch',dictionaryCount:1,curatedListCount:2,userListCount:0,hasTrainingEligibleLists:true}]),
  };
  const onStart = vi.fn(), onMaterialIntentConsumed = vi.fn();
  const selection=librarySelectionToTraining({languageCode:'nl',collection:{type:'curated',id:'demo'},query:'',filters:EMPTY_LIBRARY_ENTRY_FILTERS});
  const props={...baseProps,userId:'curated-timeout',trainingLanguageCode:'nl',hasOwnedSession:false,initialView:'setup' as const,
    lists:[...baseProps.lists,{value:'curated:demo',label:'Demo 01'}],onStart,onMaterialIntentConsumed,
    materialIntent:{key:1,userId:'curated-timeout',...selection}};
  const view=render(<AccountMaterialProvider userId="curated-timeout" repository={repository}><TrainingTodaySetup {...props} dictionariesLoading /></AccountMaterialProvider>);
  expect(await screen.findByText(/Material preferences could not be loaded/)).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Start training'})).toBeDisabled();
  expect(onMaterialIntentConsumed).not.toHaveBeenCalled();
  expect(availabilityRequests.mock.calls.at(-1)?.[0].enabled).toBe(false);
  expect(screen.queryByText('Updating card counts…')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Retry'}));
  await waitFor(()=>expect(enabledCuratedIds).toHaveBeenCalledTimes(2));
  expect(await screen.findByText(/Material preferences could not be loaded/)).toBeInTheDocument();
  expect(onMaterialIntentConsumed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Retry'}));
  await waitFor(()=>expect(enabledCuratedIds).toHaveBeenCalledTimes(3));
  view.rerender(<AccountMaterialProvider userId="curated-timeout" repository={repository}><TrainingTodaySetup {...props} dictionariesLoading={false} /></AccountMaterialProvider>);
  await waitFor(()=>expect(onMaterialIntentConsumed).toHaveBeenCalledOnce());
  await waitFor(()=>expect(screen.getByRole('button',{name:'Start training'})).toBeEnabled());
  expect(availabilityRequests.mock.calls.at(-1)?.[0]).toMatchObject({enabled:true,recipe:{draft:{materialMode:'collection',listValue:'curated:demo'}}});
  expect(onStart).not.toHaveBeenCalled();
  expect(repository.save).not.toHaveBeenCalled();
}, 15_000);


test("Create uses the account length, then a late refresh preserves a manual choice of five", async () => {
  const onStart = vi.fn();
  let resolve!: (value: typeof defaultTrainingInteractions) => void;
  const repository = {load: () => new Promise<typeof defaultTrainingInteractions>(done => {resolve = done;}), save: vi.fn()};
  render(<TrainingInteractionPreferencesProvider userId="late-length" startupSize={15} repository={repository}>
    <TrainingTodaySetup {...baseProps} userId="late-length" trainingLanguageCode="nl"
      initialDraft={{...initialDraft,sessionSize:10}} onStart={onStart} />
  </TrainingInteractionPreferencesProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Create training" }));
  fireEvent.click(screen.getByRole("button", { name: /^Session / }));
  const size = screen.getByRole("slider", { name: "Session size" });
  expect(size).toHaveAttribute("aria-valuetext", "15 cards");
  fireEvent.change(size, {target:{value:"0"}});
  await act(async () => resolve({...defaultTrainingInteractions, defaultSessionSize:10}));
  expect(size).toHaveAttribute("aria-valuetext", "5 cards");
  await calculateAndStart();
  expect(onStart).toHaveBeenCalledWith(expect.objectContaining({sessionSize:5}));
});

test.each([5,10])("a saved length of %i survives a different default for an otherwise identical recipe", async sessionSize => {
  const userId = "saved-length-" + sessionSize;
  const saved = {id:"saved", name:"Practice", draft:{...initialDraft,sessionSize}};
  seedAccount(userId, [saved]);
  const onStart = vi.fn();
  render(<TrainingInteractionPreferencesProvider userId={userId} initial={{...defaultTrainingInteractions,defaultSessionSize:15}}>
    <TrainingTodaySetup {...baseProps} userId={userId} trainingLanguageCode="nl"
      initialDraft={{...initialDraft,sessionSize:15}} onStart={onStart}/>
  </TrainingInteractionPreferencesProvider>);
  await screen.findByRole("heading", {name:saved.name, level:2});
  await calculateAndStart();
  await waitFor(() => expect(onStart).toHaveBeenCalledWith(saved.draft, saved.name, {trainingId:saved.id}));
});

test("a new account retains the explicit ten-card starter and creates a fresh training with fifteen", async () => {
  const userId = "starter-length";
  const starter = {id:"starter", name:"Dilum 100", languageCode:"nl", draft:{...initialDraft,sessionSize:10}};
  accounts.set(userId,{revision:1,starterStatus:"complete",document:{schemaVersion:1,mainTrainingId:starter.id,trainings:[starter]}});
  const onStart = vi.fn();
  render(<TrainingTodaySetup {...baseProps} userId={userId} trainingLanguageCode="nl"
    initialDraft={starter.draft} onStart={onStart}/>);
  await screen.findByRole("heading",{name:starter.name,level:2});
  await calculateAndStart();
  await waitFor(()=>expect(onStart).toHaveBeenCalledWith(starter.draft,starter.name,{trainingId:starter.id}));
  fireEvent.click(await screen.findByRole("button",{name:"Create training"}));
  await calculateAndStart();
  expect(onStart).toHaveBeenLastCalledWith(expect.objectContaining({sessionSize:15}));
  expect(accounts.get(userId)?.document.trainings[0].draft.sessionSize).toBe(10);
});

test.each(["saved","quick","deleted"])("switching away from a %s run and back only changes the overview", async kind => {
 const owner = "overview-switch-" + kind;
 const current = {id:"old",name:"Daily Dutch",draft:{...initialDraft,sessionSize:10}};
 const next = {id:"pick",name:"Transport",draft:{...initialDraft,listValue:"curated:mixed",sessionSize:5}};
 seedAccount(owner,kind === "saved" ? [current,next] : [next]);
 const onStart=vi.fn(), onContinue=vi.fn(), onLoadTraining=vi.fn(), onTrainingLanguageChange=vi.fn();
 const props={...baseProps,userId:owner,trainingLanguageCode:"nl",hasOwnedSession:true,
   lists:[...baseProps.lists,{value:next.draft.listValue,label:"Transport"}],onBrowseEditorial:vi.fn(),
   ownedSession:{id:"run",trainingId:kind==="quick"?undefined:current.id,completed:3,total:10,draft:current.draft},
   activeSessionLabel:current.name,onStart,onContinue,onLoadTraining,onTrainingLanguageChange};
 const view=render(<TrainingTodaySetup {...props}/>);
 await screen.findByRole("heading",{level:2,name:current.name});
 fireEvent.click(screen.getByRole("button",{name:next.name}));
 expect(screen.getByRole("heading",{level:2,name:next.name})).toBeVisible();
 expect(screen.getByText("5 cards")).toBeVisible();
 expect(screen.queryByRole("progressbar")).toBeNull();
 expect(screen.queryByRole("button",{name:/Continue training/})).toBeNull();
 expect(screen.queryByRole("dialog")).toBeNull();
 expect(availabilityRequests.mock.lastCall?.[0]).toMatchObject({enabled:true,recipe:{draft:next.draft}});
 // The Training tab stays mounted while a different destination is visible.
 view.rerender(<TrainingTodaySetup {...props} pauseOverviewReads/>);
 view.rerender(<TrainingTodaySetup {...props}/>);
 expect(screen.getByRole("heading",{level:2,name:next.name})).toBeVisible();
 fireEvent.click(screen.getByRole("button",{name:current.name}));
 expect(screen.getByRole("heading",{level:2,name:current.name})).toBeVisible();
 expect(screen.getByText("7 cards left")).toBeVisible();
 expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","3");
 expect(onContinue).not.toHaveBeenCalled();
 expect(onStart).not.toHaveBeenCalled();
 expect(onLoadTraining).not.toHaveBeenCalled();
 expect(onTrainingLanguageChange).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"Continue training"}));
 expect(onContinue).toHaveBeenCalledOnce();
});

test("Save to Training previews a Pick during a quick run and respects the pending grade guard",async()=>{
 const owner="pick-handoff-quick";
 const pick={id:"travel",name:"Transport",draft:{...initialDraft,sessionSize:5}};
 seedAccount(owner,[pick]);
 const onStart=vi.fn(),onContinue=vi.fn(),onLoadTraining=vi.fn(),onSavedPickConsumed=vi.fn();
 const props={...baseProps,userId:owner,trainingLanguageCode:"nl",hasOwnedSession:true,onBrowseEditorial:vi.fn(),
   ownedSession:{id:"quick",completed:3,total:15,draft:initialDraft},activeSessionLabel:"Quick run",
   onStart,onContinue,onLoadTraining,onSavedPickConsumed};
 const view=render(<TrainingTodaySetup {...props}/>);
 await screen.findByText("12 cards left");
 view.rerender(<TrainingTodaySetup {...props} savedPickIntent={{userId:owner,trainingId:pick.id}} startBlocked/>);
 expect(onSavedPickConsumed).toHaveBeenCalledOnce();
 expect(screen.getByRole("heading",{level:2,name:pick.name})).toBeVisible();
 expect(screen.getByRole("button",{name:"Start training"})).toBeDisabled();
 expect(screen.getByRole("button",{name:"Quick run"})).toBeVisible();
 expect(onStart).not.toHaveBeenCalled();
 view.rerender(<TrainingTodaySetup {...props}/>);
 fireEvent.click(screen.getByRole("button",{name:"Quick run"}));
 expect(screen.getByText("12 cards left")).toBeVisible();
 fireEvent.click(screen.getByRole("button",{name:pick.name}));
 await calculateAndStart();
 await waitFor(()=>expect(onStart).toHaveBeenCalledExactlyOnceWith(pick.draft,pick.name,{trainingId:pick.id}));
 expect(screen.queryByRole("dialog")).toBeNull();
 expect(onLoadTraining).not.toHaveBeenCalled();
 expect(onContinue).not.toHaveBeenCalled();
});

test.each(["ready","error"] as const)("previewing another language waits for Start and catalog (%s)",async catalogStatus=>{
 const catalog=await import("@/components/training/pilot/useTrainingEditorMaterial");
 const foreignLists=[{value:"curated:english",label:"English"}];
 const localCatalog=vi.spyOn(catalog,"useTrainingEditorMaterial").mockReturnValue({
   lists:foreignLists,dictionaries:[],status:"ready",reload:vi.fn(),
 });
 try {
  const owner="preview-other-language";
  const old={id:"old",name:"Daily Dutch",languageCode:"nl",draft:initialDraft};
  const next={id:"new",name:"Daily English",languageCode:"en",draft:{...initialDraft,listValue:"curated:english",sessionSize:5}};
  accounts.set(owner,{revision:1,document:{schemaVersion:1,mainTrainingId:old.id,trainings:[old,next]}});
  const onTrainingLanguageChange=vi.fn(), onStart=vi.fn(), onLoadTraining=vi.fn();
  const props={...baseProps,userId:owner,trainingLanguageCode:"nl",chosenTrainingLanguage:"nl",hasOwnedSession:true,
    onBrowseEditorial:vi.fn(),trainingLanguageOptions:[{value:"nl",label:"Dutch"},{value:"en",label:"English"}],
    ownedSession:{id:"run",languageCode:"nl",trainingId:old.id,completed:3,total:10,draft:old.draft},
    onTrainingLanguageChange,onStart,onLoadTraining};
  const view=render(<TrainingTodaySetup {...props}/>);
  fireEvent.click(await screen.findByRole("button",{name:next.name}));
  expect(screen.getByText("5 cards")).toBeVisible();
  expect(availabilityRequests.mock.lastCall?.[0]).toMatchObject({enabled:true,recipe:{languageCode:"en",draft:next.draft}});
  fireEvent.click(screen.getByRole("button",{name:old.name}));
  expect(screen.getByText("7 cards left")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:next.name}));
  expect(onTrainingLanguageChange).not.toHaveBeenCalled();
  expect(onLoadTraining).not.toHaveBeenCalled();
  await calculateAndStart();
  await waitFor(()=>expect(onTrainingLanguageChange).toHaveBeenCalledExactlyOnceWith("en"));
  expect(onStart).not.toHaveBeenCalled();
  expect(screen.getByRole("button",{name:old.name})).toBeDisabled();
  if (catalogStatus==="error") {
    view.rerender(<TrainingTodaySetup {...props} trainingLanguageCode="en" status="error" startBlocked/>);
    expect(screen.getByRole("button",{name:old.name})).toBeEnabled();
    fireEvent.click(screen.getByRole("button",{name:old.name}));
    view.rerender(<TrainingTodaySetup {...props} trainingLanguageCode="en" lists={foreignLists}/>);
    expect(screen.getByText("7 cards left")).toBeVisible();
    expect(screen.getByRole("button",{name:"Continue training"})).toBeEnabled();
    expect(onStart).not.toHaveBeenCalled();
    return;
  }
  view.rerender(<TrainingTodaySetup {...props} trainingLanguageCode="en" lists={foreignLists}/>);
  await waitFor(()=>expect(onStart).toHaveBeenCalledExactlyOnceWith(next.draft,next.name,{trainingId:next.id}));
 } finally { localCatalog.mockRestore(); }
});

test.each([
  {primary: "en", secondary: null, allowed: false},
  {primary: "nl", secondary: null, allowed: true},
  {primary: "en", secondary: "ru", allowed: true},
])("a paused Dutch run resolves translation for an English preview ($primary / $secondary)", async ({primary, secondary, allowed}) => {
  const catalog = await import("@/components/training/pilot/useTrainingEditorMaterial");
  const lists = [{value: "curated:english", label: "English"}];
  const localCatalog = vi.spyOn(catalog, "useTrainingEditorMaterial").mockReturnValue({
    lists, dictionaries: [], status: "ready", reload: vi.fn(),
  });
  try {
    const userId = "translation-preview-" + primary + secondary;
    const old = {id: "old", name: "Dutch", languageCode: "nl", draft: initialDraft};
    const next = {id: "next", name: "English practice", languageCode: "en", draft: {
      ...initialDraft, family: "word-in-context" as const, listValue: "curated:english",
      modes: ["definition-to-word" as const], sessionSize: 5 as const,
    }};
    accounts.set(userId, {revision: 1, document: {schemaVersion: 1, mainTrainingId: old.id, trainings: [old, next]}});
    const props = {...baseProps, userId, trainingLanguageCode: "nl", chosenTrainingLanguage: "nl",
      translationTargetLanguageCode: primary, secondaryTranslationTargetLanguageCode: secondary,
      trainingLanguageOptions: [{value: "nl", label: "Dutch"}, {value: "en", label: "English"}],
      ownedSession: {id: "run", languageCode: "nl", trainingId: old.id, completed: 3, total: 10, draft: old.draft},
      onTrainingLanguageChange: vi.fn(), onStart: vi.fn()};
    const view = render(<TrainingTodaySetup {...props}/>);
    fireEvent.click(await screen.findByRole("button", {name: next.name}));
    expect(props.onTrainingLanguageChange).not.toHaveBeenCalled();
    const preview = availabilityRequests.mock.lastCall?.[0];
    expect(preview.recipe.languageCode).toBe("en");
    expect(JSON.parse(preview.refresh).at(-1)).toBe(primary === "en" ? secondary : primary);
    const start = screen.getByRole("button", {name: "Start training"});
    if (!allowed) {
      expect(start).toBeDisabled();
      expect(screen.getByText("Choose a translation language in Settings to use this exercise.")).toBeVisible();
      return;
    }
    expect(start).toBeEnabled();
    fireEvent.click(start);
    expect(props.onTrainingLanguageChange).toHaveBeenCalledExactlyOnceWith("en");
    expect(props.onStart).not.toHaveBeenCalled();
    view.rerender(<TrainingTodaySetup {...props} trainingLanguageCode="en" lists={lists}/>);
    await waitFor(() => expect(props.onStart).toHaveBeenCalledExactlyOnceWith(next.draft, next.name, {trainingId: next.id}));
  } finally { localCatalog.mockRestore(); }
});
