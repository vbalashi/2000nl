import { checkExerciseBack, goBackFrom } from "./support/trainingBack";
import {fetchExerciseChoice,saveExerciseChoice} from "@/lib/platform/exerciseChoiceClient";
vi.mock("@/lib/platform/exerciseChoiceClient",()=>({fetchExerciseChoice:vi.fn(),saveExerciseChoice:vi.fn()}));
import {TrainingInteractionPreferencesProvider, defaultTrainingInteractions} from "@/components/practice/ui/TrainingInteractionPreferences";
import { exerciseTransitionLoadingContract, trainingLifecyclePresentationContract } from "./support/trainingLifecycleContract";
const focusedNotes=vi.hoisted(()=>({read:vi.fn(),refresh:undefined as undefined|(()=>void|Promise<unknown>)}));
vi.mock("@/lib/platform/entryNoteMaterialClient",()=>({readEntryNoteMaterial:focusedNotes.read}));
vi.mock("@/lib/events/userEventHints",async importOriginal=>{
 const actual=await importOriginal<typeof import("@/lib/events/userEventHints")>();
 return {...actual,useUserEventHints:(...args:Parameters<typeof actual.useUserEventHints>)=>{
  if(args[1].includes("notes.changed"))focusedNotes.refresh=args[2];return actual.useUserEventHints(...args);
 }};
});
const currentAcknowledge = vi.hoisted(()=>vi.fn());
vi.mock("@/lib/platform/trainingCurrentCardClient",()=>({acknowledgeCurrentTrainingCard:currentAcknowledge,readCurrentTrainingCard:vi.fn()}));
import {CardTranslationLanguagesProvider} from "@/components/practice/article/AdditionalCardTranslation";
import { requestPlatformV2LibraryTranslation } from "@/lib/platform/platformV2LibraryClient";
vi.mock("@/lib/platform/platformV2LibraryClient", () => ({ requestPlatformV2LibraryTranslation: vi.fn() }));
import { readCurrentTrainingCard } from "@/lib/platform/trainingCurrentCardClient";
import * as reportClient from "@/lib/feedback/diagnosticReportClient";
import { publishDictionaryTranslationReady } from "@/lib/translation/dictionaryTranslationEvents";
import { getUiMessages } from "@/lib/uiMessages";
const recordedStudy = vi.hoisted(() => vi.fn());
vi.mock("@/components/training/useRecordedStudyTime", () => ({ useRecordedStudyTime: recordedStudy }));
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TrainingSentenceSession } from "@/components/training/pilot/TrainingSentenceSession";
import { fetchNextPlatformV2TranslationTrainingSessionExercise, markPlatformV2TranslationTrainingSessionMemberUnavailable, performPlatformV2TranslationExerciseAction } from "@/lib/platform/platformV2TranslationExerciseClient";
import { loadSentenceExerciseContent, prepareSentenceExerciseTranslation } from "@/lib/training/sentenceExerciseLoader";
import { readTranslationTrainingStats } from "@/lib/training/translationStatsClient";
import { performTrainingExclusion } from "@/lib/platform/trainingExclusionClient";
import { resolvePlatformV2Audio } from "@/lib/platform/platformV2TrainingMediaClient";
import { goedGroup } from "./platformV2IdiomHierarchyFixture";

vi.mock("@/lib/platform/platformV2TranslationExerciseClient", () => ({
  fetchNextPlatformV2TranslationTrainingSessionExercise: vi.fn(),
  markPlatformV2TranslationTrainingSessionMemberUnavailable: vi.fn(),
  reserveNextTranslationTrainingCard: vi.fn().mockResolvedValue(null),
  performPlatformV2TranslationExerciseAction: vi.fn(),
}));
vi.mock("@/lib/training/sentenceExerciseLoader", () => ({
  loadSentenceExerciseContent: vi.fn(),
  prepareSentenceExerciseTranslation: vi.fn(),
}));
vi.mock("@/lib/training/translationStatsClient", () => ({ readTranslationTrainingStats: vi.fn() }));
vi.mock("@/lib/platform/trainingExclusionClient", () => ({ performTrainingExclusion: vi.fn() }));
vi.mock("@/lib/platform/platformV2TrainingMediaClient", () => ({ resolvePlatformV2Audio: vi.fn() }));

const session = { contractVersion: "platform-translation-exercise-session-v1" as const, sessionId: "sentence-session", exerciseFamily: "translation" as const, direction: "recall" as const, sessionSize: "1", requestedTotal: 1, plannedNew: 1, plannedReview: 0, plannedPractice: 0 as const, plannedTotal: 1, plannedAt: "2026-09-24T12:00:00Z", runStatus: "active" as const, runGeneration: 1, completedActions: 0, completionReason: null, members: [] };
const candidate = { status: "ready" as const, sessionId: session.sessionId, ordinal: 1, targetId: "target-sentence", targetKey: "translation:target-sentence", family: "translation" as const, direction: "recall" as const, entryId: "entry-goed", contentNodeId: "idiom-example-goed", sourcePath: "raw.meanings[0].examples[0]", sourceRevision: "rev-1", sourceTextFingerprint: "fingerprint-idiom-example-goed", queueSource: "new" as const, state: null };
const content = (() => {
  const group = structuredClone(goedGroup);
  const entry = group.entries.find((item) => item.kind === "sense-card")!;
  const sentence = entry.contentNodes.find((node) => node.contentNodeId === candidate.contentNodeId)!;
  sentence.translations = [{ translationId: "translation-1", targetLanguageCode: "ru", status: "ready", text: "Переведённый пример.", sourceTextFingerprint: sentence.sourceTextFingerprint, translationPolicyVersion: "v1" }];
  return { group, entry, sentence };
})();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchExerciseChoice).mockResolvedValue({targetId:"target-sentence",entryId:"entry-goed",family:"translation",direction:"recall",marks:{},revision:"revision"});
  vi.mocked(saveExerciseChoice).mockResolvedValue(undefined);
  vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockReset().mockResolvedValue(candidate);
  vi.mocked(loadSentenceExerciseContent).mockReset();
  focusedNotes.read.mockReset().mockResolvedValue([]);focusedNotes.refresh=undefined;
  vi.mocked(requestPlatformV2LibraryTranslation).mockResolvedValue("pending");
  vi.mocked(readTranslationTrainingStats).mockResolvedValue({ contractVersion: "training-translation-stats-v1", newCardsToday: 1, reviewCardsDone: 0, reviewCardsDue: 0, totalCardsStarted: 1, totalCardsInScope: 1 });
  vi.mocked(performTrainingExclusion).mockResolvedValue({} as never);
  vi.mocked(prepareSentenceExerciseTranslation).mockResolvedValue({ state: "ready" });
});

test("browser Back in a translation cancels drafts on both sides before exiting", async () => {
  const exit = vi.fn();
  vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state: "ready", content} as never);
  render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl"
    translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={exit} />);
  await checkExerciseBack(exit);
  expect(saveExerciseChoice).not.toHaveBeenCalled();
  expect(performPlatformV2TranslationExerciseAction).not.toHaveBeenCalled();
});

test("browser Back from a completed sentence session exits without restarting", async () => {
  vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValueOnce({
    status: "completed", sessionId: session.sessionId, completedActions: 1, requestedTotal: 1,
  });
  const exit = vi.fn(), restart = vi.fn(), edit = vi.fn();
  render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl"
    translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={exit} onRestart={restart} onEdit={edit} />);
  await screen.findByText("Session complete");
  await goBackFrom(1);
  expect(exit).toHaveBeenCalledOnce();
  expect(restart).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
  expect(performPlatformV2TranslationExerciseAction).not.toHaveBeenCalled();
});

test.each([null, "en"])("prepares the next latched sentence with additional %s without advancing or grading", async (additional) => {
  const second = {
    ordinal: 2, targetId: "target-next", queueSource: "new" as const,
    consumedAt: null, unavailableAt: null, unavailableReason: null,
    entryId: "entry-next", contentNodeId: "example-next",
    family: "translation" as const, direction: "recall" as const,
  };
  const third = { ...second, ordinal: 3, targetId: "target-third", entryId: "entry-third", contentNodeId: "example-third" };
  const sessionWithLookahead = {
    ...session, requestedTotal: 3, plannedTotal: 3,
    members: [
      { ordinal: 1, targetId: candidate.targetId, queueSource: "new" as const, consumedAt: null, unavailableAt: null, unavailableReason: null, entryId: candidate.entryId, contentNodeId: candidate.contentNodeId, family: "translation" as const, direction: "recall" as const },
      second,
      third,
    ],
  };
  vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValue(candidate);
  vi.mocked(loadSentenceExerciseContent).mockResolvedValue({ state: "ready", content } as never);
  render(<CardTranslationLanguagesProvider primary="ru" secondary={additional}><TrainingSentenceSession userId="user-1" session={sessionWithLookahead} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} /></CardTranslationLanguagesProvider>);

  expect(await screen.findByText("Переведённый пример.")).toBeVisible();
  await waitFor(() => expect(requestPlatformV2LibraryTranslation).toHaveBeenCalledTimes(additional ? 2 : 1));
  if (additional) expect(requestPlatformV2LibraryTranslation).toHaveBeenCalledWith(expect.objectContaining({entryId: second.entryId,targetLanguageCode: additional,background: true}));
  expect(requestPlatformV2LibraryTranslation).toHaveBeenCalledWith(expect.objectContaining({
    entryId: second.entryId,
    targetLanguageCode: "ru",
    background: true,
  }));
  expect(requestPlatformV2LibraryTranslation).not.toHaveBeenCalledWith(expect.objectContaining({ entryId: third.entryId }));
  expect(performPlatformV2TranslationExerciseAction).not.toHaveBeenCalled();
  expect(markPlatformV2TranslationTrainingSessionMemberUnavailable).not.toHaveBeenCalled();
});

test("sentence session reveals the selected translation, grades the same identity and continues", async () => {
  const onProgress = vi.fn();
  const presented = vi.fn();
  vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValueOnce(candidate).mockResolvedValueOnce({ status: "completed", sessionId: session.sessionId, completedActions: 1, requestedTotal: 1 });
  vi.mocked(loadSentenceExerciseContent).mockResolvedValue({ state: "ready", content } as never);
  vi.mocked(performPlatformV2TranslationExerciseAction).mockResolvedValue({} as never);
  render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} onProgress={onProgress} onCurrentCardContextChange={presented} />);
  expect(await screen.findByText("Переведённый пример.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
  expect(screen.getByText(content.sentence.text)).toBeVisible();
  expect(presented).toHaveBeenLastCalledWith(expect.objectContaining({cardSide:"back", exercise:{prompt:"Переведённый пример.", answer:content.sentence.text}}));
  const answerTranslation = screen.getByText("Переведённый пример.");
  expect(answerTranslation).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Good" }));
  await waitFor(() => expect(performPlatformV2TranslationExerciseAction).toHaveBeenCalledWith(expect.objectContaining({ trainingSessionId: session.sessionId, candidate: expect.objectContaining({ targetId: candidate.targetId, family: "translation", direction: "recall" }), reviewResult: "success" }), "user-1"));
  expect(await screen.findByText("Session complete")).toBeVisible();
  expect(onProgress.mock.calls.map(([update]) => update)).toEqual([
    {sessionId:session.sessionId,completedActions:1,completionReason:null},
    {sessionId:session.sessionId,completedActions:1,completionReason:"completed"},
  ]);
});

test("Report freezes the selected example and its current translation on each open", async () => {
  vi.stubEnv("NEXT_PUBLIC_AUTHOR_ENTRY_ARCHIVE_ENABLED", "true");
  const capture = vi.spyOn(reportClient, "freezeSenseCardDiagnosticSnapshot");
  try {
    const initial = structuredClone(content);
    initial.entry.reportContentRevision = "a".repeat(64);
    initial.entry.sourceVersion = 1;
    const refreshed = structuredClone(initial);
    refreshed.sentence.translations[0].text = "Обновлённый пример.";
    const permitId = "75300000-0000-4000-8000-000000000001";
    currentAcknowledge.mockResolvedValue({permitId, expiresAt: new Date(Date.now() + 60_000).toISOString(), runGeneration: 1});
    vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state: "ready", content: initial});
    vi.mocked(readCurrentTrainingCard).mockResolvedValue({groups: [refreshed.group]} as never);
    render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl"
      translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", {name: "Report"}));
    expect(capture).toHaveBeenCalledOnce();
    await act(async () => publishDictionaryTranslationReady({entryId: candidate.entryId, targetLanguageCode: "ru"}));
    await waitFor(() => expect(readCurrentTrainingCard).toHaveBeenCalledWith(
      "user-1", expect.objectContaining({permitId, entryId: candidate.entryId, cardTypeId: "word-to-definition"}), expect.anything(),
    ));
    expect(capture).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", {name: "Back"}));
    await screen.findByText("Обновлённый пример.");
    fireEvent.click(screen.getByRole("button", {name: "Report"}));
    const snapshots: reportClient.SenseCardDiagnosticSnapshot[] = capture.mock.results.map(result => result.value);
    expect(snapshots).toHaveLength(2);
    for (const snapshot of snapshots) {
      expect(snapshot.target).toEqual({kind: "content-node", nodeKind: "example", entryId: candidate.entryId,
        contentNodeId: candidate.contentNodeId, sourceTextFingerprint: candidate.sourceTextFingerprint});
    }
    expect(snapshots.map(snapshot => snapshot.entry.contentNodes.find(
      node => node.contentNodeId === candidate.contentNodeId,
    )!.translations[0].text)).toEqual(["Переведённый пример.", "Обновлённый пример."]);
  } finally {
    capture.mockRestore();
    vi.unstubAllEnvs();
  }
});

test("a pending translation stays on the same session member and can be retried", async () => {
  vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValue(candidate);
  vi.mocked(loadSentenceExerciseContent).mockResolvedValueOnce({ state: "translation-pending" }).mockResolvedValueOnce({ state: "ready", content } as never);
  render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Переведённый пример.")).toBeVisible();
  expect(markPlatformV2TranslationTrainingSessionMemberUnavailable).not.toHaveBeenCalled();
  expect(performPlatformV2TranslationExerciseAction).not.toHaveBeenCalled();
});

test("pending preparation is announced as waiting and automatically recovers the same member", async () => {
  vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValue(candidate);
  vi.mocked(loadSentenceExerciseContent).mockResolvedValueOnce({ state: "translation-pending" }).mockResolvedValueOnce({ state: "ready", content } as never);
  render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} />);
  expect(await screen.findByText("Translation is being prepared…")).toHaveClass("sr-only");
  expect(screen.getByTestId("training-session-state").querySelector("[data-translation-loading]")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await act(async () => publishDictionaryTranslationReady({ entryId: candidate.entryId, targetLanguageCode: "ru" }));
  await waitFor(() => expect(screen.getByText("Переведённый пример.")).toBeVisible());
  expect(loadSentenceExerciseContent).toHaveBeenLastCalledWith(expect.objectContaining({ candidate, force: false }));
  expect(markPlatformV2TranslationTrainingSessionMemberUnavailable).not.toHaveBeenCalled();
  expect(performPlatformV2TranslationExerciseAction).not.toHaveBeenCalled();
});


test("active time waits for prepared sentence content and pauses with the enclosing surface", async () => {
  vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValue(candidate);
  vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state:"ready",content} as never);
  const view = (enabled: boolean) => <TrainingSentenceSession studyTimeEnabled={enabled} userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} />;
  const {rerender}=render(view(true));
  expect(recordedStudy.mock.lastCall?.[0].enabled).toBe(false);
  await waitFor(()=>expect(recordedStudy.mock.lastCall?.[0]).toMatchObject({family:"sentence",ownerId:"user-1",sessionId:session.sessionId,entryId:candidate.entryId,targetId:candidate.targetId,enabled:true}));
  fireEvent.click(screen.getByRole("button",{name:"Show answer"}));
  expect(recordedStudy.mock.lastCall?.[0].enabled).toBe(true);
  rerender(view(false)); expect(recordedStudy.mock.lastCall?.[0].enabled).toBe(false);
});

afterEach(() => { vi.unstubAllEnvs(); });

test("sentence session uses the approved shared shell", async () => {
  vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValue(candidate);
  vi.mocked(loadSentenceExerciseContent).mockResolvedValue({ state: "ready", content } as never);
  render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} />);
  await screen.findByRole("button", { name: "Show answer" });
  expect(screen.getByTestId("training-session-chrome")).toHaveAttribute("data-visual-spec", "training-approved-v1");
  expect(screen.queryByTestId("training-session-footer-progress")).not.toBeInTheDocument();
});

for (const language of ["en", "nl", "ru"] as const) {
  test(`approved sentence preparation failure has separate retry and exit owners in ${language}`, async () => {
    vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValue(candidate);
    vi.mocked(loadSentenceExerciseContent).mockRejectedValue(new Error("lookup_unavailable"));
    const onExit = vi.fn();
    const labels = getUiMessages(language);
    render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl"
      translationTargetLanguageCode="ru" interfaceLanguage={language} onExit={onExit} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(labels.trainingExercises.sentence.failed);
    fireEvent.click(screen.getByRole("button", {name:labels.trainingExercises.sentence.retry}));
    await waitFor(()=>expect(loadSentenceExerciseContent).toHaveBeenCalledTimes(2));
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", {name:labels.trainingSession.back})).not.toBeInTheDocument();
    const close = screen.getByTestId("training-session-chrome").querySelector<HTMLButtonElement>('[data-onboarding="session-close"]');
    expect(close).toBeEnabled();
    fireEvent.click(close!);
    expect(onExit).toHaveBeenCalledOnce();
    expect(performPlatformV2TranslationExerciseAction).not.toHaveBeenCalled();
    expect(markPlatformV2TranslationTrainingSessionMemberUnavailable).not.toHaveBeenCalled();
  });
}

test("parent callback replacement keeps the revealed sentence and does not reload its member",async()=>{
 vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValue(candidate);
 vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state:"ready",content} as never);
 const view=(onSessionSuperseded:()=>void)=><TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} onSessionSuperseded={onSessionSuperseded}/>;
 const rendered=render(view(vi.fn()));await screen.findByRole("button",{name:"Show answer"});
 fireEvent.click(screen.getByRole("button",{name:"Show answer"}));expect(screen.getByText(content.sentence.text)).toBeVisible();
 rendered.rerender(view(vi.fn()));
 await waitFor(()=>expect(screen.getByRole("button",{name:"Good"})).toBeVisible());
 expect(screen.queryByRole("button",{name:"Show answer"})).not.toBeInTheDocument();
 expect(fetchNextPlatformV2TranslationTrainingSessionExercise).toHaveBeenCalledTimes(1);
 expect(performPlatformV2TranslationExerciseAction).not.toHaveBeenCalled();
});

test("the next authoritative supersession uses the latest callback without reloading on callback replacement",async()=>{
 const previous=vi.fn(),latest=vi.fn();
 vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValueOnce(candidate).mockResolvedValueOnce({status:"superseded"} as never);
 vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state:"ready",content} as never);
 vi.mocked(performPlatformV2TranslationExerciseAction).mockResolvedValue({} as never);
 const view=(callback:()=>void)=><TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} onSessionSuperseded={callback}/>;
 const rendered=render(view(previous));await screen.findByRole("button",{name:"Show answer"});
 fireEvent.click(screen.getByRole("button",{name:"Show answer"}));rendered.rerender(view(latest));
 fireEvent.click(screen.getByRole("button",{name:"Good"}));await waitFor(()=>expect(latest).toHaveBeenCalledTimes(1));
 expect(previous).not.toHaveBeenCalled();expect(fetchNextPlatformV2TranslationTrainingSessionExercise).toHaveBeenCalledTimes(2);
});

test("sentence display acknowledgement binds recall target before reveal",async()=>{
 vi.stubEnv("NEXT_PUBLIC_AUTHOR_ENTRY_ARCHIVE_ENABLED","true");
 try{
  let release!:(permit:unknown)=>void;currentAcknowledge.mockReset().mockImplementation(()=>new Promise(resolve=>{release=resolve;}));
  vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValue(candidate);
  vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state:"ready",content:{...content,entry:{...content.entry,sourceVersion:1}}} as never);
  render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()}/>);
  await waitFor(()=>expect(currentAcknowledge).toHaveBeenCalledOnce());
  expect(currentAcknowledge.mock.calls[0][1]).toMatchObject({sessionId:session.sessionId,targetId:candidate.targetId,entryId:candidate.entryId,cardTypeId:"translation:recall",direction:"recall",sourceVersion:1,stateRevision:"untracked"});
  expect(screen.queryByRole("button",{name:"Show answer"})).not.toBeInTheDocument();
  await act(async()=>release({permitId:"75300000-0000-4000-8000-000000000001",expiresAt:new Date(Date.now()+60_000).toISOString(),runGeneration:1}));
  await screen.findByRole("button",{name:"Show answer"});
 }finally{vi.unstubAllEnvs();}
});


test.each(["play","leave"])("sentence audio uses the exact example and handles %s",async action=>{
  let finish!:(url:string)=>void;
  vi.mocked(resolvePlatformV2Audio).mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const play=vi.fn();
  vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state:"ready",content:{...content,group:{...content.group,header:{...content.group.header,audio:{audioId:"audio-example",actionId:"play-audio",contentLanguageCode:"nl"}}}}});
  const view=render(<TrainingSentenceSession userId="user" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} onPlayResolvedAudio={play}/>);
  await screen.findByText("Переведённый пример.");
  fireEvent.click(screen.getByRole("button",{name:"Show answer"}));
  fireEvent.click(screen.getByRole("button",{name:/Play/}));
  await waitFor(()=>expect(resolvePlatformV2Audio).toHaveBeenCalledOnce());
  const input=vi.mocked(resolvePlatformV2Audio).mock.calls[0][0];
  expect(input).toMatchObject({entryId:content.entry.entryId,node:{contentNodeId:content.sentence.contentNodeId,sourceTextFingerprint:content.sentence.sourceTextFingerprint}});
  if(action==="leave")view.unmount();
  await act(async()=>finish("blob:sentence"));
  if(action==="leave"){expect(input.signal?.aborted).toBe(true);expect(play).not.toHaveBeenCalled();}
  else expect(play).toHaveBeenCalledWith("blob:sentence",content.sentence.text);
});

test("sentence notes clear on revoke hints without advancing, grading or hiding the revealed answer",async()=>{
 const note={noteId:"teacher-note",ownerUserId:"teacher",text:"Live teaching note",revision:"1",isOwn:false};
 focusedNotes.read.mockResolvedValueOnce([note]);
 vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValue(candidate);
 vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state:"ready",content:{...content,entry:{...content.entry,noteMaterial:[{...note,text:"Cached teaching note"}]}}} as never);
 render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()}/>);
 fireEvent.click(await screen.findByRole("button",{name:"Show answer"}));await screen.findByText("Live teaching note");expect(screen.queryByText("Cached teaching note")).not.toBeInTheDocument();
 let finish!:(notes:unknown)=>void;focusedNotes.read.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));let pending:Promise<unknown>;
 act(()=>{pending=Promise.resolve(focusedNotes.refresh!());});expect(screen.queryByText("Live teaching note")).not.toBeInTheDocument();expect(screen.getByRole("button",{name:"Good"})).toBeInTheDocument();
 await act(async()=>{finish([]);await pending;});expect(screen.queryByText("Live teaching note")).not.toBeInTheDocument();expect(screen.getByRole("button",{name:"Good"})).toBeInTheDocument();
 expect(fetchNextPlatformV2TranslationTrainingSessionExercise).toHaveBeenCalledOnce();expect(performPlatformV2TranslationExerciseAction).not.toHaveBeenCalled();
});

exerciseTransitionLoadingContract("sentence", () => {
  vi.mocked(loadSentenceExerciseContent).mockReset().mockResolvedValue({
    state: "ready",
    content: { ...content, entry: { ...content.entry, sourceVersion: 1 } },
  } as never);
  return {
    view: () => <TrainingSentenceSession userId="user-1" session={{ ...session, plannedTotal: 2, requestedTotal: 2 }} contentLanguageCode="nl"
      translationTargetLanguageCode={"ru"} interfaceLanguage="en" onExit={vi.fn()} />,
    next: vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise),
    acknowledge: currentAcknowledge,
    action: vi.mocked(performPlatformV2TranslationExerciseAction),
    candidate,
  };
});

trainingLifecyclePresentationContract("sentence", () => {
  vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockReset().mockResolvedValue(candidate);
  vi.mocked(loadSentenceExerciseContent).mockReset().mockResolvedValue({state:"ready",content:{...content,entry:{...content.entry,sourceVersion:1}}} as never);
  return {view:(active,blocked,refreshing)=><TrainingSentenceSession interactionDisabled={blocked} authorityRefreshing={refreshing} presentationActive={active} userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()}/>,
    read:vi.mocked(loadSentenceExerciseContent),acknowledge:currentAcknowledge,action:vi.mocked(performPlatformV2TranslationExerciseAction),
    target:{sessionId:session.sessionId,entryId:candidate.entryId,cardTypeId:"translation:recall"}};
});

test('unlimited sentence session shows its exact count without dots',async()=>{
 vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValue(candidate);
 vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state:'ready',content} as never);
 render(<TrainingSentenceSession userId="user-1" session={{...session,requestedTotal:2661,completedActions:42}} sessionSize="all-due-today" contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()}/>);
 await screen.findByText('Переведённый пример.');
 expect(screen.getByTestId('training-session-position')).toHaveTextContent('42 / 2661');
 expect(screen.queryByRole('progressbar')).toBeNull();
});


test("keeps the same bead track during preparation, grading and completion", async () => {
  let finish!: (value: Awaited<ReturnType<typeof fetchNextPlatformV2TranslationTrainingSessionExercise>>) => void;
  vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValueOnce(candidate).mockImplementationOnce(() => new Promise(resolve => {finish=resolve;}));
  vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state:"ready",content} as never);
  vi.mocked(performPlatformV2TranslationExerciseAction).mockResolvedValue({} as never);
  render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} />);
  const progress=screen.getByRole("progressbar");
  expect(progress).toHaveAttribute("aria-valuenow","0");
  fireEvent.click(await screen.findByRole("button",{name:"Show answer"}));
  fireEvent.click(screen.getByRole("button",{name:"Good"}));
  await waitFor(()=>expect(fetchNextPlatformV2TranslationTrainingSessionExercise).toHaveBeenCalledTimes(2));
  expect(screen.getByRole("progressbar")).toBe(progress);
  await act(async()=>finish({status:"completed",sessionId:session.sessionId,completedActions:1,requestedTotal:1}));
  await screen.findByText("Session complete");
  expect(screen.getByRole("progressbar")).toBe(progress);
  expect(progress).toHaveAttribute("aria-valuenow","1");
  expect(screen.queryByTestId("training-session-position")).toBeNull();
});


test.each(["face","answer"])("upward audio on %s keeps the exercise and controls steady", async side => {
  vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValue(candidate);
  vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state:"ready",content:{...content,group:{...content.group,header:{...content.group.header,audio:{audioId:"test-audio",actionId:"play-audio",contentLanguageCode:"nl"}}}}} as never);
  let finish!: (url:string)=>void;
  vi.mocked(resolvePlatformV2Audio).mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const play=vi.fn();
  render(<TrainingInteractionPreferencesProvider userId="gesture" initial={{...defaultTrainingInteractions,audioSwipe:true}}>
    <TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} onPlayResolvedAudio={play}/>
  </TrainingInteractionPreferencesProvider>);
  const reveal=await screen.findByRole("button",{name:"Show answer"});
  if(side==="answer")fireEvent.click(reveal);
  const controls=screen.getAllByRole("button").filter(button=>!button.hasAttribute("disabled"));
  const shell=screen.getByTestId("training-sense-card-shell"),progress=screen.getByRole("progressbar");
  const swipe=()=>{
    fireEvent.touchStart(shell,{touches:[{clientX:100,clientY:200}]});
    fireEvent.touchMove(shell,{touches:[{clientX:100,clientY:140}]});
    fireEvent.touchEnd(shell,{touches:[],changedTouches:[{clientX:100,clientY:140}]});
  };
  swipe();
  await waitFor(()=>expect(resolvePlatformV2Audio).toHaveBeenCalledOnce());
  expect(screen.getByTestId("training-sense-card-shell")).toBe(shell);
  expect(screen.getByRole("progressbar")).toBe(progress);
  for(const button of controls)expect(button).toBeEnabled();
  swipe();expect(resolvePlatformV2Audio).toHaveBeenCalledOnce();
  await act(async()=>finish("blob:exercise"));
  expect(play).toHaveBeenCalledOnce();
});

test.each([false,true])('sentence Known choice before/after reveal: %s',async revealed=>{
 vi.mocked(fetchNextPlatformV2TranslationTrainingSessionExercise).mockResolvedValueOnce(candidate).mockResolvedValueOnce({status:'completed',sessionId:session.sessionId,completedActions:1,requestedTotal:1});
 vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state:'ready',content} as never);
 render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()}/>);
 if(revealed)fireEvent.click(await screen.findByRole('button',{name:'Show answer'}));
 fireEvent.click(await screen.findByRole('button',{name:'Mark as known'}));
 await screen.findByRole('button',{name:'Return to learning'});expect(screen.queryByRole('menu')).not.toBeInTheDocument();
 expect(screen.getAllByRole('group')).toHaveLength(1);expect(saveExerciseChoice).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Next'}));await screen.findByText('Session complete');
 expect(saveExerciseChoice).toHaveBeenCalledWith(expect.objectContaining({targetId:'target-sentence',knownDirections:['recall']}),'entry-goed');
 expect(performPlatformV2TranslationExerciseAction).not.toHaveBeenCalled();
});

test('sentence choice stays disabled while loading and Back cancels without writing',async()=>{
 let resolve!:(value:Awaited<ReturnType<typeof fetchExerciseChoice>>)=>void;
 vi.mocked(fetchExerciseChoice).mockReturnValue(new Promise(r=>{resolve=r;}));
 vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state:'ready',content} as never);
 const view=render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Mark as known'}));
 expect(screen.getByRole('button',{name:'Next'})).toBeDisabled();
 await act(async()=>resolve({targetId:candidate.targetId,entryId:candidate.entryId,family:'translation',direction:'recall',marks:{},revision:'revision'}));
 await screen.findByRole('button',{name:'Return to learning'});
 view.rerender(<TrainingSentenceSession interactionDisabled userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()}/>);
 expect(screen.getByRole('button',{name:'Next'})).toBeDisabled();expect(screen.getByRole('button',{name:'Go back'})).toBeDisabled();
 view.rerender(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()}/>);
 fireEvent.click(screen.getByRole('button',{name:'Go back'}));expect(saveExerciseChoice).not.toHaveBeenCalled();expect(performTrainingExclusion).not.toHaveBeenCalled();
});

test("sentence answers keep their word details action", async () => {
  vi.mocked(loadSentenceExerciseContent).mockResolvedValue({state:"ready",content} as never);
  const openDetails = vi.fn();
  render(<TrainingSentenceSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} onOpenDetails={openDetails} />);
  fireEvent.click(await screen.findByRole("button", {name:"Show answer"}));
  expect(screen.queryByRole("button", {name:"Full article"})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name:"Word details"}));
  expect(openDetails).toHaveBeenCalledWith(expect.objectContaining({group: content.group, entry: content.entry}));
});
