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
import { getUiMessages } from "@/lib/uiMessages";
const recordedStudy = vi.hoisted(() => vi.fn());
vi.mock("@/components/training/useRecordedStudyTime", () => ({ useRecordedStudyTime: recordedStudy }));
import { performTrainingExclusion } from "@/lib/platform/trainingExclusionClient";
import { TrainingExclusionUndoNotice } from "@/components/training/v2/TrainingExclusionUndoNotice";
import { rememberExclusionUndo } from "@/components/training/v2/trainingExclusionUndoStore";
vi.mock("@/lib/platform/trainingExclusionClient", () => ({ performTrainingExclusion: vi.fn() }));
import * as reportClient from "@/lib/feedback/diagnosticReportClient";
import React from "react";
import { readIdiomTrainingStats } from "@/lib/training/idiomStatsClient";
vi.mock("@/lib/training/idiomStatsClient", () => ({ readIdiomTrainingStats: vi.fn() }));
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TrainingIdiomSession } from "@/components/training/pilot/TrainingIdiomSession";
import {
  fetchNextPlatformV2IdiomTrainingSessionExercise,
  markPlatformV2IdiomTrainingSessionMemberUnavailable,
  performPlatformV2IdiomExerciseAction,
} from "@/lib/platform/platformV2IdiomExerciseClient";
import {
  singleSenseEntry,
  singleSenseGroup,
} from "./platformV2TrainingFixture";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import {
  requestPlatformV2Translation,
  resolvePlatformV2Audio,
} from "@/lib/platform/platformV2TrainingMediaClient";
import { loadIdiomExerciseContent } from "@/lib/training/idiomExerciseLoader";

vi.mock("@/lib/platform/platformV2IdiomExerciseClient", () => ({
  fetchNextPlatformV2IdiomTrainingSessionExercise: vi.fn(),
  markPlatformV2IdiomTrainingSessionMemberUnavailable: vi.fn(),
  reserveNextIdiomTrainingCard: vi.fn().mockResolvedValue(null),
  performPlatformV2IdiomExerciseAction: vi.fn(),
}));
vi.mock("@/lib/training/idiomExerciseLoader", () => ({
  loadIdiomExerciseContent: vi.fn(),
}));

vi.mock("@/lib/platform/platformV2TrainingMediaClient", () => ({
  requestPlatformV2Translation: vi.fn(),
  resolvePlatformV2Audio: vi.fn(),
}));

const t = (key: string) => platformV2Message("en", key);
const session = {
  contractVersion: "platform-idiom-exercise-session-v2" as const,
  sessionId: "session-1",
  exerciseFamily: "idiom" as const,
  direction: "direct" as const,
  sessionSize: "1",
  requestedTotal: 1,
  plannedNew: 1,
  plannedReview: 0,
  plannedPractice: 0 as const,
  plannedTotal: 1,
  plannedAt: "2026-09-24T12:00:00Z",
  runStatus: "active" as const,
  runGeneration: 1,
  completedActions: 0,
  completionReason: null,
  members: [],
};
const candidate = {
  status: "ready" as const,
  sessionId: "session-1",
  ordinal: 1,
  targetId: "target-1",
  targetKey: "idiom:target-1:direct",
  family: "idiom" as const,
  direction: "direct" as const,
  entryId: "entry-1",
  contentNodeId: "node-1",
  expressionSourcePath: "meanings[0].idioms[0].expression",
  explanationSourcePath: "meanings[0].idioms[0].explanation",
  exampleSourcePaths: [],
  sourceRevision: "revision-1",
  sourceTextFingerprint: "fingerprint-1",
  queueSource: "new" as const,
  state: null,
};
const content = {
  headword: "klaar",
  group: {
    ...singleSenseGroup,
    header: { ...singleSenseGroup.header, text: "klaar" },
  },
  entry: {
    ...singleSenseEntry,
    entryId: "entry-1",
    contentNodes: [],
    reportContentRevision: "a".repeat(64),
    capabilities: [
      {
        actionId: "request-translation" as const,
        elementId: "translate",
        messageKey: "senseCard.translation.request",
        target: { kind: "entry" as const, entryId: "entry-1" },
        targetLanguageCode: "ru",
      },
      {
        actionId: "report-content" as const,
        elementId: "report",
        messageKey: "senseCard.report",
        target: { kind: "content-node" as const, entryId: "entry-1", contentNodeId: "node-1", sourceTextFingerprint: "fingerprint-1" },
      },
    ],
  },
  expression: {
    contentNodeId: "node-1",
    parentContentNodeId: null,
    kind: "idiom" as const,
    order: 1,
    text: "ergens echt genoeg van hebben",
    sourceTextFingerprint: "fingerprint-1",
    translations: [],
  },
  explanation: {
    contentNodeId: "node-2",
    parentContentNodeId: "node-1",
    kind: "idiom-explanation" as const,
    order: 2,
    text: "iets niet meer willen",
    sourceTextFingerprint: "explanation-1",
    translations: [],
  },
  examples: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchExerciseChoice).mockResolvedValue({targetId:"target-1",entryId:"entry-1",family:"idiom",direction:"direct",marks:{},revision:"revision"});
  vi.mocked(saveExerciseChoice).mockResolvedValue(undefined);
  focusedNotes.read.mockReset().mockResolvedValue([]);focusedNotes.refresh=undefined;
  vi.mocked(requestPlatformV2Translation).mockReset().mockResolvedValue("pending");
  rememberExclusionUndo(null);
  vi.mocked(readIdiomTrainingStats).mockResolvedValue({contractVersion: "training-idiom-stats-v1", newCardsToday: 2, reviewCardsDone: 3, reviewCardsDue: 4, totalCardsStarted: 12, totalCardsInScope: 30});
});

test.each(["direct", "reverse"] as const)("browser Back in an active %s idiom cancels drafts on both sides before exiting", async direction => {
  const current = {...candidate, direction, targetKey: `idiom:target-1:${direction}`};
  vi.mocked(fetchExerciseChoice).mockResolvedValue({
    targetId: current.targetId, entryId: current.entryId, family: "idiom", direction, marks: {}, revision: "revision",
  });
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValueOnce(current);
  const exit = vi.fn();
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state: "ready", content} as never);
  render(<TrainingIdiomSession userId="user-1" session={{...session,direction}} contentLanguageCode="nl"
    translationTargetLanguageCode={null} interfaceLanguage="en" onExit={exit} />);
  await checkExerciseBack(exit);
  expect(saveExerciseChoice).not.toHaveBeenCalled();
  expect(performPlatformV2IdiomExerciseAction).not.toHaveBeenCalled();
});

test("browser Back from a completed idiom session exits without restarting", async () => {
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValueOnce({
    status: "completed", sessionId: session.sessionId, completedActions: 1, requestedTotal: 1,
  });
  const exit = vi.fn(), restart = vi.fn(), edit = vi.fn();
  render(<TrainingIdiomSession userId="user-1" session={session} contentLanguageCode="nl"
    translationTargetLanguageCode={null} interfaceLanguage="en" onExit={exit} onRestart={restart} onEdit={edit} />);
  await screen.findByText("Session complete");
  await goBackFrom(1);
  expect(exit).toHaveBeenCalledOnce();
  expect(restart).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
  expect(performPlatformV2IdiomExerciseAction).not.toHaveBeenCalled();
});

test("direct idiom reveals complete content and records the self-assessment", async () => {
  const onProgress = vi.fn();
  const dispatch = vi.spyOn(window, "dispatchEvent");
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise)
    .mockResolvedValueOnce(candidate)
    .mockResolvedValueOnce({
      status: "completed",
      sessionId: "session-1",
      completedActions: 1,
      requestedTotal: 1,
    });
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({
    state: "ready",
    content,
  } as never);
  vi.mocked(performPlatformV2IdiomExerciseAction).mockResolvedValue(
    {} as never,
  );

  render(
    <TrainingIdiomSession
      userId="user-1"
      session={session}
      contentLanguageCode="nl"
      translationTargetLanguageCode={null}
      interfaceLanguage="en"
      onProgress={onProgress}
      onExit={vi.fn()}
    />,
  );
  expect(
    await screen.findByText("ergens echt genoeg van hebben"),
  ).toBeInTheDocument();
  const timingDetails = dispatch.mock.calls
    .map(([event]) => event)
    .filter(
      (event): event is CustomEvent =>
        event instanceof CustomEvent &&
        event.type === "2000nl:training-transition-timing",
    )
    .map((event) => event.detail);
  expect(timingDetails).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        stage: "idiom.session-next",
        outcome: "ready",
      }),
      expect.objectContaining({
        stage: "idiom.content-lookup",
        outcome: "ready",
      }),
      expect.objectContaining({
        stage: "transition.total",
        outcome: "continue-ready",
      }),
    ]),
  );
  expect(
    screen.getByRole("button", { name: "Show answer" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
  expect(screen.getByText("iets niet meer willen")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Good" }));
  await waitFor(() =>
    expect(performPlatformV2IdiomExerciseAction).toHaveBeenCalledWith(
      expect.objectContaining({
        trainingSessionId: "session-1",
        reviewResult: "success",
      }),
      "user-1",
    ),
  );
  expect(await screen.findByText("Session complete")).toBeVisible();
  expect(onProgress.mock.calls.map(([progress]) => progress)).toEqual([
    {sessionId:session.sessionId,completedActions:1,completionReason:null},
    {sessionId:session.sessionId,completedActions:1,completionReason:"completed"},
  ]);
});

test("the idiom answer exposes the same header and secondary actions as word cards", async () => {
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(
    candidate,
  );
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({
    state: "ready",
    content,
  } as never);
  render(
    <TrainingIdiomSession
      userId="user-1"
      session={session}
      contentLanguageCode="nl"
      translationTargetLanguageCode="ru"
      interfaceLanguage="en"
      onExit={vi.fn()}
      onPlayResolvedAudio={vi.fn()}
      onOpenDetails={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Show answer" }));
  expect(
    screen.getByRole("button", { name: t("senseCard.audio.play") }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: t("senseCard.translation.request") }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: t("senseCard.wordDetails.open") }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Report" })).toBeInTheDocument();
});

test.each([['direct',false],['direct',true],['reverse',false],['reverse',true]] as const)("Known choice for %s, revealed=%s", async (direction,revealed) => {
  const presented = vi.fn();
  const current={...candidate,direction,targetKey:`idiom:target-1:${direction}`};
  vi.mocked(fetchExerciseChoice).mockResolvedValue({targetId:current.targetId,entryId:current.entryId,family:'idiom',direction,marks:direction==='direct'?{reverse:'mark'}:{direct:'mark'},revision:'revision'});
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValueOnce(current).mockResolvedValueOnce({status:'completed',sessionId:session.sessionId,completedActions:1,requestedTotal:1});
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state:'ready',content} as never);
  render(<TrainingIdiomSession onCurrentCardContextChange={presented} userId="user-1" session={{...session,direction}} contentLanguageCode="nl" translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()}/>);
  if(revealed)fireEvent.click(await screen.findByRole('button',{name:'Show answer'}));
  await waitFor(() => expect(presented).toHaveBeenLastCalledWith(expect.objectContaining({
    cardSide:revealed ? "back" : "front",
    exercise:direction === "direct" ? {prompt:content.expression.text,answer:content.explanation.text}
      : {prompt:content.explanation.text,answer:content.expression.text},
  })));
  fireEvent.click(await screen.findByRole('button',{name:'Mark as known'}));
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  await screen.findAllByRole('button',{name:'Return to learning'});
  expect(saveExerciseChoice).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Go back'}));
  expect(saveExerciseChoice).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Mark as known'}));
  await screen.findAllByRole('button',{name:'Return to learning'});
  fireEvent.click(screen.getByRole('button',{name:'Next'}));
  expect(await screen.findByText('Session complete')).toBeInTheDocument();
  expect(saveExerciseChoice).toHaveBeenCalledWith(expect.objectContaining({targetId:'target-1',trainingSessionId:'session-1',knownDirections:expect.arrayContaining(['direct','reverse'])}),'entry-1');
  expect(performPlatformV2IdiomExerciseAction).not.toHaveBeenCalled();
});

test('idiom selection submits only the chosen direction',async()=>{
 vi.mocked(fetchExerciseChoice).mockResolvedValue({targetId:'target-1',entryId:'entry-1',family:'idiom',direction:'direct',marks:{reverse:'existing'},revision:'revision'});
 vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValueOnce(candidate).mockResolvedValueOnce({status:'completed',sessionId:session.sessionId,completedActions:1,requestedTotal:1});
 vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state:'ready',content} as never);
 render(<TrainingIdiomSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Mark as known'}));await screen.findAllByRole('button',{name:'Return to learning'});
 const reverse=screen.getByRole('group',{name:getUiMessages('en').trainingHistory.exercises.idiomReverse});
 fireEvent.click(within(reverse).getByRole('button',{name:'Return to learning'}));fireEvent.click(screen.getByRole('button',{name:'Next'}));
 await screen.findByText('Session complete');expect(saveExerciseChoice).toHaveBeenCalledWith(expect.objectContaining({knownDirections:['direct']}),'entry-1');
});

test('uncertain Known retry keeps the original intent',async()=>{
 vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValueOnce(candidate).mockResolvedValueOnce({status:'completed',sessionId:session.sessionId,completedActions:1,requestedTotal:1});
 vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state:'ready',content} as never);
 vi.mocked(saveExerciseChoice).mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(undefined);
 render(<TrainingIdiomSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Mark as known'}));await screen.findByRole('button',{name:'Return to learning'});
 fireEvent.click(screen.getByRole('button',{name:'Next'}));await screen.findByRole('alert');
 expect(screen.getByRole('button',{name:'Go back'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Next'}));
 await screen.findByText('Session complete');expect(vi.mocked(saveExerciseChoice).mock.calls[1]).toEqual(vi.mocked(saveExerciseChoice).mock.calls[0]);
});

test("header actions use the selected content and do not consume a review", async () => {
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(
    candidate,
  );
  const prepared = { ...content,
    entry: { ...content.entry, capabilities: content.entry.capabilities.filter(cap => cap.actionId !== "request-translation") },
    expression: { ...content.expression, translations: [{translationId:"ready",targetLanguageCode:"ru",status:"ready",text:"с меня хватит",sourceTextFingerprint:content.expression.sourceTextFingerprint,translationPolicyVersion:"current"}] },
  };
  vi.mocked(loadIdiomExerciseContent).mockResolvedValueOnce({state:"ready",content} as never).mockResolvedValue({state:"ready",content:prepared} as never);
  vi.mocked(resolvePlatformV2Audio).mockResolvedValue("/audio/klaar.mp3");
  vi.mocked(requestPlatformV2Translation).mockResolvedValue("ready");
  const play = vi.fn(),
    details = vi.fn();
  render(
    <TrainingIdiomSession
      userId="user-1"
      session={session}
      contentLanguageCode="nl"
      translationTargetLanguageCode="ru"
      interfaceLanguage="en"
      onExit={vi.fn()}
      onPlayResolvedAudio={play}
      onOpenDetails={details}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Show answer" }));
  fireEvent.click(
    screen.getByRole("button", { name: t("senseCard.audio.play") }),
  );
  await waitFor(() =>
    expect(play).toHaveBeenCalledWith("/audio/klaar.mp3", "klaar"),
  );
  expect(resolvePlatformV2Audio).toHaveBeenCalledWith(
    expect.objectContaining({ text: "klaar", cacheOwnerId: "user-1" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: t("senseCard.wordDetails.open") }),
  );
  expect(details).toHaveBeenCalledWith({
    group: content.group,
    entry: prepared.entry,
  });
  fireEvent.click(
    screen.getByRole("button", { name: t("senseCard.translation.request") }),
  );
  await waitFor(() =>
    expect(loadIdiomExerciseContent).toHaveBeenCalledTimes(2),
  );
  expect(requestPlatformV2Translation).toHaveBeenCalledWith(
    content.entry.capabilities[0],
    { signal: expect.any(AbortSignal) },
  );
  expect(performPlatformV2IdiomExerciseAction).not.toHaveBeenCalled();
  expect(fetchNextPlatformV2IdiomTrainingSessionExercise).toHaveBeenCalledTimes(
    1,
  );
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
});

test("an audio response after leaving the card does not start playback", async () => {
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(
    candidate,
  );
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({
    state: "ready",
    content,
  } as never);
  let finish!: (url: string) => void;
  vi.mocked(resolvePlatformV2Audio).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const play = vi.fn();
  const view = render(
    <TrainingIdiomSession
      userId="user-1"
      session={session}
      contentLanguageCode="nl"
      translationTargetLanguageCode={null}
      interfaceLanguage="en"
      onExit={vi.fn()}
      onPlayResolvedAudio={play}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Show answer" }));
  fireEvent.click(
    screen.getByRole("button", { name: t("senseCard.audio.play") }),
  );
  view.unmount();
  finish("/audio/old.mp3");
  await Promise.resolve();
  await Promise.resolve();
  expect(play).not.toHaveBeenCalled();
});

test("report targets the selected idiom and keeps the canonical entry projection", async () => {
  const snapshot = vi.spyOn(reportClient, "freezeSenseCardDiagnosticSnapshot");
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(
    candidate,
  );
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({
    state: "ready",
    content,
  } as never);
  render(
    <TrainingIdiomSession
      userId="user-1"
      session={session}
      contentLanguageCode="nl"
      translationTargetLanguageCode={null}
      interfaceLanguage="en"
      onExit={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Show answer" }));
  fireEvent.click(screen.getByRole("button", { name: "Report" }));
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(snapshot).toHaveBeenCalledWith(
    expect.objectContaining({
      entry: expect.objectContaining({
        contentNodes: content.entry.contentNodes,
      }),
      target: {
        kind: "content-node",
        entryId: content.entry.entryId,
        contentNodeId: content.expression.contentNodeId,
        nodeKind: "idiom",
        sourceTextFingerprint: content.expression.sourceTextFingerprint,
      },
    }),
  );
  expect(performPlatformV2IdiomExerciseAction).not.toHaveBeenCalled();
});


test.each(["en", "nl", "ru"] as const)(
  "uses the shared session frame, progress and utilities in %s",
  async (interfaceLanguage) => {
    vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(candidate);
    vi.mocked(loadIdiomExerciseContent).mockResolvedValue({ state: "ready", content } as never);
    const onHistory = vi.fn();
    const onExit = vi.fn();
    const { container } = render(
      <TrainingIdiomSession
        userId="user-1"
        session={{ ...session, requestedTotal: 5, completedActions: 2 }}
        contentLanguageCode="nl"
        translationTargetLanguageCode={null}
        interfaceLanguage={interfaceLanguage}
        onHistory={onHistory}
        onExit={onExit}
      />,
    );
    await screen.findByText("ergens echt genoeg van hebben");
    expect(container.querySelector("[data-training-session-main]")).toBeInTheDocument();
    expect(screen.queryByTestId("training-session-position")).toBeNull();
    expect(screen.getByTestId("training-session-progress-track")).toHaveAttribute("aria-valuemax", "5");
    expect(screen.getByTestId("training-session-progress-track")).toHaveAttribute("aria-valuenow", "2");
    const chrome = screen.getByTestId("training-session-chrome");
    const utilities = chrome.querySelectorAll("button");
    expect(utilities).toHaveLength(2);
    fireEvent.click(utilities[0]!);
    fireEvent.click(utilities[1]!);
    expect(onHistory).toHaveBeenCalledOnce();
    expect(onExit).toHaveBeenCalledOnce();
  },
);

test("failed grading keeps its frozen intent retry outside the clipped card frame", async () => {
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(candidate);
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({ state: "ready", content } as never);
  vi.mocked(performPlatformV2IdiomExerciseAction).mockRejectedValueOnce(new Error("offline"));
  render(<TrainingIdiomSession userId="user-1" session={session}
    contentLanguageCode="nl" translationTargetLanguageCode={null}
    interfaceLanguage="en" onExit={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Show answer" }));
  fireEvent.click(screen.getByRole("button", { name: "Good" }));
  const alert = await screen.findByRole("alert");
  expect(alert.closest('[data-testid="training-card-frame"]')).toBeNull();
  expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Good" })).toBeDisabled();
});

test.each(["audio", "translation"] as const)("failed %s stays inside the shared flex card layout", async (action) => {
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(candidate);
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({ state: "ready", content } as never);
  if (action === "audio") {
    vi.mocked(resolvePlatformV2Audio).mockRejectedValueOnce(new Error("offline"));
  } else {
    vi.mocked(requestPlatformV2Translation).mockRejectedValue(new Error("offline"));
  }
  render(<TrainingIdiomSession userId="user-1" session={session}
    contentLanguageCode="nl" translationTargetLanguageCode="ru"
    interfaceLanguage="en" onExit={vi.fn()} onPlayResolvedAudio={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Show answer" }));
  fireEvent.click(screen.getByRole("button", { name: t(action === "audio" ? "senseCard.audio.play" : "senseCard.translation.request") }));
  const alert = await screen.findByRole("alert");
  if (action === "audio") {
    expect(alert.parentElement).toBe(screen.getByTestId("training-exercise-card"));
    expect(alert).toHaveClass("shrink-0");
  } else {
    expect(alert.closest("[data-translation-language]")).toHaveAttribute("data-translation-language","ru");
    expect(alert.querySelector("button")).toBeEnabled();
  }
  expect(screen.getByRole("button", { name: "Good" })).toBeEnabled();
});

test.each(["direct","reverse"] as const)("standalone %s loads translations inside the answer without a notice", async direction => {
  const definition = {...content.expression,kind:"definition",text:"Iets niet meer willen."};
  const example = {...definition,contentNodeId:"example",kind:"example",text:"Nu ben ik er klaar mee."};
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue({...candidate,direction});
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state:"ready",content:{
    ...content,standalone:true,expression:definition,explanation:definition,examples:[example],
    entry:{...content.entry,contentNodes:[definition,example]},
  }} as never);
  const {container} = render(<TrainingIdiomSession userId="user-1" session={{...session,direction}}
    contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Show answer"}));
  expect(requestPlatformV2Translation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:t("senseCard.translation.request")}));
  await waitFor(()=>expect(container.querySelectorAll("[data-translation-loading]")).toHaveLength(3));
  expect(container).not.toHaveTextContent("Translation is being prepared");
  expect(screen.getByTestId("training-answer-scroll").querySelectorAll("[data-translation-loading]")).toHaveLength(3);
  expect(screen.getByRole("button",{name:"Good"})).toBeEnabled();
  fireEvent.click(screen.getByRole("button",{name:t("senseCard.translation.request")}));
  for (const field of container.querySelectorAll("[data-translation-loading]")) expect(field.closest('[aria-hidden="true"] > div')).not.toBeNull();
  expect(requestPlatformV2Translation).toHaveBeenCalledOnce();
});

test("authoritative counters refresh after a grade while the session uses approved chrome", async () => {
  let resolveStats!: (value: Awaited<ReturnType<typeof readIdiomTrainingStats>>) => void;
  vi.mocked(readIdiomTrainingStats).mockImplementationOnce(() => new Promise(resolve => { resolveStats = resolve; }));
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise)
    .mockResolvedValueOnce(candidate)
    .mockResolvedValueOnce({status:"completed",completedActions:1,requestedTotal:1});
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({ state:"ready",content } as never);
  vi.mocked(performPlatformV2IdiomExerciseAction).mockResolvedValue({} as never);
  render(<TrainingIdiomSession userId="user-1" session={session}
    contentLanguageCode="nl" translationTargetLanguageCode={null}
    interfaceLanguage="en" onExit={vi.fn()} />);
  const reveal = await screen.findByRole("button",{name:"Show answer"});
  expect(screen.getByTestId("training-session-chrome")).toBeInTheDocument();
  expect(screen.queryByTestId("training-session-footer-progress")).not.toBeInTheDocument();
  resolveStats({contractVersion:"training-idiom-stats-v1",newCardsToday:2,
    reviewCardsDone:3,reviewCardsDue:4,totalCardsStarted:12,totalCardsInScope:30});
  await waitFor(() => expect(readIdiomTrainingStats).toHaveBeenCalledOnce());
  vi.mocked(readIdiomTrainingStats).mockResolvedValueOnce({contractVersion:"training-idiom-stats-v1",
    newCardsToday:3,reviewCardsDone:3,reviewCardsDue:5,totalCardsStarted:13,totalCardsInScope:30});
  fireEvent.click(reveal);
  fireEvent.click(screen.getByRole("button",{name:"Good"}));
  await waitFor(() => expect(readIdiomTrainingStats).toHaveBeenCalledTimes(2));
  expect(readIdiomTrainingStats).toHaveBeenCalledTimes(2);
  expect(readIdiomTrainingStats).toHaveBeenLastCalledWith(session.sessionId);
});


test("active time waits for prepared idiom content and pauses with the enclosing surface", async () => {
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(candidate);
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state:"ready",content} as never);
  const view = (enabled: boolean) => <TrainingIdiomSession studyTimeEnabled={enabled} userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="en" interfaceLanguage="en" onExit={vi.fn()} />;
  const {rerender}=render(view(true));
  expect(recordedStudy.mock.lastCall?.[0].enabled).toBe(false);
  await waitFor(()=>expect(recordedStudy.mock.lastCall?.[0]).toMatchObject({family:"idiom",ownerId:"user-1",sessionId:session.sessionId,entryId:candidate.entryId,targetId:candidate.targetId,enabled:true}));
  fireEvent.click(screen.getByRole("button",{name:"Show answer"}));
  expect(recordedStudy.mock.lastCall?.[0].enabled).toBe(true);
  rerender(view(false)); expect(recordedStudy.mock.lastCall?.[0].enabled).toBe(false);
});

afterEach(() => { vi.unstubAllEnvs(); });

test("idiom session uses the approved shared shell", async () => {
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(candidate);
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({ state: "ready", content } as never);
  render(<TrainingIdiomSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()} />);
  await screen.findByRole("button", { name: "Show answer" });
  expect(screen.getByTestId("training-session-chrome")).toHaveAttribute("data-visual-spec", "training-approved-v1");
  expect(screen.queryByTestId("training-session-footer-progress")).not.toBeInTheDocument();
});

for (const language of ["en", "nl", "ru"] as const) {
  test(`approved idiom preparation failure has separate retry and exit owners in ${language}`, async () => {
    vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(candidate);
    vi.mocked(loadIdiomExerciseContent).mockRejectedValue(new Error("lookup_unavailable"));
    const onExit = vi.fn();
    const labels = getUiMessages(language);
    render(<TrainingIdiomSession userId="user-1" session={session} contentLanguageCode="nl"
      translationTargetLanguageCode="ru" interfaceLanguage={language} onExit={onExit} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(labels.trainingExercises.idiom.failed);
    fireEvent.click(screen.getByRole("button", {name:labels.trainingExercises.idiom.retry}));
    await waitFor(()=>expect(loadIdiomExerciseContent).toHaveBeenCalledTimes(2));
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", {name:labels.trainingSession.back})).not.toBeInTheDocument();
    const close = screen.getByTestId("training-session-chrome").querySelector<HTMLButtonElement>('[data-onboarding="session-close"]');
    expect(close).toBeEnabled();
    fireEvent.click(close!);
    expect(onExit).toHaveBeenCalledOnce();
    expect(performPlatformV2IdiomExerciseAction).not.toHaveBeenCalled();
    expect(markPlatformV2IdiomTrainingSessionMemberUnavailable).not.toHaveBeenCalled();
  });
}

test('empty idiom plan uses shared terminal actions without suggesting another empty batch',async()=>{
 vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue({status:'exhausted',completedActions:0,requestedTotal:5} as never);
 const edit=vi.fn(),home=vi.fn(),restart=vi.fn();
 render(<TrainingIdiomSession userId="user-1" session={{...session,requestedTotal:5,plannedNew:0,plannedReview:0,plannedTotal:0}} contentLanguageCode="nl" translationTargetLanguageCode={null} interfaceLanguage="en" onExit={home} onEdit={edit} onRestart={restart}/>);
 expect(await screen.findByText('No cards available for this training right now')).toBeVisible();
 expect(screen.getByTestId('training-completion')).toBeInTheDocument();
 expect(screen.queryByText('Session complete')).toBeNull();expect(screen.queryByRole('button',{name:'Another 15 cards'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Modify training'}));fireEvent.click(screen.getByRole('button',{name:'Back to home'}));expect(edit).toHaveBeenCalledOnce();expect(home).toHaveBeenCalledOnce();expect(restart).not.toHaveBeenCalled();
});
test('partially consumed idiom plan exhausted by unavailable remaining members shows honest completion count',async()=>{
 vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue({status:'exhausted',completedActions:2,requestedTotal:5} as never);
 render(<TrainingIdiomSession userId="user-1" session={{...session,requestedTotal:5,plannedTotal:3,completedActions:2}} contentLanguageCode="nl" translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()} onEdit={vi.fn()} onRestart={vi.fn()}/>);
 expect(await screen.findByText('Session complete')).toBeVisible();expect(screen.getByText('2 cards')).toBeVisible();expect(screen.queryByText('No cards available for this training right now')).toBeNull();
});
test('review-only three completed then zero plan explains due availability without silently including new idioms',async()=>{
 vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue({status:'exhausted',completedActions:3,requestedTotal:5} as never);
 const view=(id:string,planned:number,completed:number)=><TrainingIdiomSession key={id} userId="user-1" session={{...session,sessionId:id,requestedTotal:5,plannedTotal:planned,plannedNew:0,plannedReview:planned,completedActions:completed}} cardFilter="review" contentLanguageCode="nl" translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()} onEdit={vi.fn()} onRestart={vi.fn()}/>;
 const {rerender}=render(view('review-three',3,3));expect(await screen.findByText('3 cards')).toBeVisible();
 vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue({status:'exhausted',completedActions:0,requestedTotal:5} as never);
 rerender(view('review-zero',0,0));expect(await screen.findByText('No idioms are due now. Include new cards in training settings to start learning more.')).toBeVisible();
 expect(screen.queryByRole('button',{name:'Another 15 cards'})).toBeNull();expect(screen.queryByText('0 cards')).toBeNull();expect(performPlatformV2IdiomExerciseAction).not.toHaveBeenCalled();
});

test('unavailable planned review members use generic empty copy rather than falsely asserting no idioms due',async()=>{
 vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue({status:'exhausted',completedActions:0,requestedTotal:5} as never);
 render(<TrainingIdiomSession userId="user-1" session={{...session,plannedTotal:3,plannedReview:3,plannedNew:0}} cardFilter="review" contentLanguageCode="nl" translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()} onEdit={vi.fn()}/>);
 expect(await screen.findByText('No cards available for this training right now')).toBeVisible();expect(screen.queryByText(/No idioms are due now/)).toBeNull();
});

test("idiom display acknowledgement binds its exercise target before reveal",async()=>{
 vi.stubEnv("NEXT_PUBLIC_AUTHOR_ENTRY_ARCHIVE_ENABLED","true");
 try{
  let release!:(permit:unknown)=>void;currentAcknowledge.mockReset().mockImplementation(()=>new Promise(resolve=>{release=resolve;}));
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(candidate);
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state:"ready",content:{...content,entry:{...content.entry,sourceVersion:1}}} as never);
  const openDetails=vi.fn();
  render(<TrainingIdiomSession onOpenDetails={openDetails} userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()}/>);
  await waitFor(()=>expect(currentAcknowledge).toHaveBeenCalledOnce());
  expect(currentAcknowledge.mock.calls[0][1]).toMatchObject({sessionId:session.sessionId,targetId:candidate.targetId,entryId:candidate.entryId,cardTypeId:"idiom:direct",direction:"direct",sourceVersion:1,stateRevision:"untracked"});
  expect(screen.queryByRole("button",{name:"Show answer"})).not.toBeInTheDocument();
  release({permitId:"75300000-0000-4000-8000-000000000001",expiresAt:new Date(Date.now()+60_000).toISOString(),runGeneration:1});
  await screen.findByRole("button",{name:"Show answer"});
  fireEvent.click(screen.getByRole("button",{name:"Show answer"}));
  fireEvent.click(screen.getByRole("button",{name:t("senseCard.wordDetails.open")}));
  expect(openDetails).toHaveBeenCalledWith(expect.objectContaining({currentCard:{sessionId:session.sessionId,permitId:"75300000-0000-4000-8000-000000000001"}}));
 }finally{vi.unstubAllEnvs();}
});

test("idiom notes clear on revoke hints without advancing, grading or hiding the revealed answer",async()=>{
 const note={noteId:"teacher-note",ownerUserId:"teacher",text:"Live teaching note",revision:"1",isOwn:false};
 focusedNotes.read.mockResolvedValueOnce([note]);
 vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(candidate);
 vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state:"ready",content:{...content,entry:{...content.entry,noteMaterial:[{...note,text:"Cached teaching note"}]}}} as never);
 render(<TrainingIdiomSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()}/>);
 fireEvent.click(await screen.findByRole("button",{name:"Show answer"}));await screen.findByText("Live teaching note");expect(screen.queryByText("Cached teaching note")).not.toBeInTheDocument();
 let finish!:(notes:unknown)=>void;focusedNotes.read.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));let pending:Promise<unknown>;
 act(()=>{pending=Promise.resolve(focusedNotes.refresh!());});expect(screen.queryByText("Live teaching note")).not.toBeInTheDocument();expect(screen.getByRole("button",{name:"Good"})).toBeInTheDocument();
 await act(async()=>{finish([]);await pending;});expect(screen.queryByText("Live teaching note")).not.toBeInTheDocument();expect(screen.getByRole("button",{name:"Good"})).toBeInTheDocument();
 expect(fetchNextPlatformV2IdiomTrainingSessionExercise).toHaveBeenCalledOnce();expect(performPlatformV2IdiomExerciseAction).not.toHaveBeenCalled();
});

test.each([false, true])("superseded idiom next leaves recovery Retry behind (after retry: %s)", async (retryFirst) => {
  const replaced = vi.fn();
  const next = vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise);
  next.mockReset().mockResolvedValue({status:"superseded",sessionId:session.sessionId} as never);
  if (retryFirst) next.mockRejectedValueOnce(new Error("offline"));
  render(<TrainingIdiomSession userId="user-1" session={session} contentLanguageCode="nl"
    translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()} onSessionSuperseded={replaced} />);
  if (retryFirst) fireEvent.click(await screen.findByRole("button",{name:getUiMessages("en").trainingExercises.idiom.retry}));
  await waitFor(()=>expect(replaced).toHaveBeenCalledOnce());
  expect(screen.queryByRole("button",{name:getUiMessages("en").trainingExercises.idiom.retry})).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Show answer"})).not.toBeInTheDocument();
  expect(performPlatformV2IdiomExerciseAction).not.toHaveBeenCalled();
});

test("rejected stale idiom grade invalidates presentation without accepting progress",async()=>{
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockReset().mockResolvedValue(candidate);
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state:"ready",content} as never);
  vi.mocked(performPlatformV2IdiomExerciseAction).mockRejectedValue(new Error("training_session_superseded"));
  const replaced=vi.fn(),progress=vi.fn();
  render(<TrainingIdiomSession userId="user-1" session={session} contentLanguageCode="nl"
    translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()} onSessionSuperseded={replaced} onProgress={progress} />);
  fireEvent.click(await screen.findByRole("button",{name:"Show answer"}));
  fireEvent.click(screen.getByRole("button",{name:"Good"}));
  await waitFor(()=>expect(replaced).toHaveBeenCalledOnce());
  expect(screen.queryByRole("button",{name:"Good"})).not.toBeInTheDocument();
  expect(progress).not.toHaveBeenCalled();
  expect(fetchNextPlatformV2IdiomTrainingSessionExercise).toHaveBeenCalledOnce();
});

test("a fresh idiom run can start after replacement and uses the latest recovery callback",async()=>{
  const oldCallback=vi.fn(),currentCallback=vi.fn();
  let resolve!:(value: Awaited<ReturnType<typeof fetchNextPlatformV2IdiomTrainingSessionExercise>>)=>void;
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockReset().mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state:"ready",content} as never);
  const view=(id:string,callback:()=>void)=><TrainingIdiomSession key={id} userId="user-1" session={{...session,sessionId:id}} contentLanguageCode="nl"
    translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()} onSessionSuperseded={callback}/>;
  const {rerender}=render(view("session-1",oldCallback));
  rerender(view("session-1",currentCallback));
  await act(async()=>{resolve({status:"superseded",sessionId:"session-1"} as never);});
  expect(currentCallback).toHaveBeenCalledOnce();expect(oldCallback).not.toHaveBeenCalled();
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue({...candidate,sessionId:"session-2"});
  rerender(view("session-2",currentCallback));
  expect(await screen.findByRole("button",{name:"Show answer"})).toBeVisible();
  expect(fetchNextPlatformV2IdiomTrainingSessionExercise).toHaveBeenLastCalledWith("user-1","session-2");
});

test("superseded idiom run falls back to exit when no recovery callback is supplied",async()=>{
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockReset().mockResolvedValue({status:"superseded",sessionId:session.sessionId} as never);
  const exit=vi.fn();
  render(<TrainingIdiomSession userId="user-1" session={session} contentLanguageCode="nl"
    translationTargetLanguageCode={null} interfaceLanguage="en" onExit={exit}/>);
  await waitFor(()=>expect(exit).toHaveBeenCalledOnce());
});

test("a superseded response during idiom preparation uses replacement recovery",async()=>{
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockReset().mockResolvedValue(candidate);
  vi.mocked(loadIdiomExerciseContent).mockRejectedValue(new Error("training_session_superseded"));
  const replaced=vi.fn();
  render(<TrainingIdiomSession userId="user-1" session={session} contentLanguageCode="nl"
    translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()} onSessionSuperseded={replaced}/>);
  await waitFor(()=>expect(replaced).toHaveBeenCalledOnce());
  expect(screen.queryByRole("button",{name:getUiMessages("en").trainingExercises.idiom.retry})).not.toBeInTheDocument();
});

test("late rejected grading from an unmounted idiom run cannot replace its successor",async()=>{
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockReset().mockResolvedValue(candidate);
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state:"ready",content} as never);
  let reject!:(error:Error)=>void;
  vi.mocked(performPlatformV2IdiomExerciseAction).mockImplementationOnce(()=>new Promise((_,fail)=>{reject=fail;}));
  const replaced=vi.fn(),progress=vi.fn();
  const view=(id:string)=><TrainingIdiomSession key={id} userId="user-1" session={{...session,sessionId:id}} contentLanguageCode="nl"
    translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()} onSessionSuperseded={replaced} onProgress={progress}/>;
  const {rerender}=render(view("session-1"));
  fireEvent.click(await screen.findByRole("button",{name:"Show answer"}));
  fireEvent.click(screen.getByRole("button",{name:"Good"}));
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue({...candidate,sessionId:"session-2"});
  rerender(view("session-2"));
  await screen.findByRole("button",{name:"Show answer"});
  await act(async()=>{reject(new Error("training_session_superseded"));});
  expect(replaced).not.toHaveBeenCalled();expect(progress).not.toHaveBeenCalled();
  expect(screen.getByRole("button",{name:"Show answer"})).toBeVisible();
});

exerciseTransitionLoadingContract("idiom", () => {
  vi.mocked(loadIdiomExerciseContent).mockReset().mockResolvedValue({
    state: "ready",
    content: { ...content, entry: { ...content.entry, sourceVersion: 1 } },
  } as never);
  return {
    view: () => <TrainingIdiomSession userId="user-1" session={{ ...session, plannedTotal: 2, requestedTotal: 2 }} contentLanguageCode="nl"
      translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()} />,
    next: vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise),
    acknowledge: currentAcknowledge,
    action: vi.mocked(performPlatformV2IdiomExerciseAction),
    candidate,
  };
});

trainingLifecyclePresentationContract("idiom", () => {
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockReset().mockResolvedValue(candidate);
  vi.mocked(loadIdiomExerciseContent).mockReset().mockResolvedValue({state:"ready",content:{...content,entry:{...content.entry,sourceVersion:1}}} as never);
  return {view:(active,blocked,refreshing)=><TrainingIdiomSession interactionDisabled={blocked} authorityRefreshing={refreshing} presentationActive={active} userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()}/>,
    read:vi.mocked(loadIdiomExerciseContent),acknowledge:currentAcknowledge,action:vi.mocked(performPlatformV2IdiomExerciseAction),
    target:{sessionId:session.sessionId,entryId:candidate.entryId,cardTypeId:"idiom:direct"}};
});

test('unlimited idiom session shows its exact count without dots',async()=>{
 vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(candidate);
 vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state:'ready',content} as never);
 render(<TrainingIdiomSession userId="user-1" session={{...session,requestedTotal:2661,completedActions:42}} sessionSize="all-due-today" contentLanguageCode="nl" translationTargetLanguageCode={null} interfaceLanguage="en" onExit={vi.fn()}/>);
 await screen.findByText('ergens echt genoeg van hebben');
 expect(screen.getByTestId('training-session-position')).toHaveTextContent('42 / 2661');
 expect(screen.queryByRole('progressbar')).toBeNull();
});


test("keeps the same bead track during preparation, grading and completion", async () => {
  let finish!: (value: Awaited<ReturnType<typeof fetchNextPlatformV2IdiomTrainingSessionExercise>>) => void;
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValueOnce(candidate).mockImplementationOnce(() => new Promise(resolve => {finish=resolve;}));
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state:"ready",content} as never);
  vi.mocked(performPlatformV2IdiomExerciseAction).mockResolvedValue({} as never);
  render(<TrainingIdiomSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} />);
  const progress=screen.getByRole("progressbar");
  expect(progress).toHaveAttribute("aria-valuenow","0");
  fireEvent.click(await screen.findByRole("button",{name:"Show answer"}));
  fireEvent.click(screen.getByRole("button",{name:"Good"}));
  await waitFor(()=>expect(fetchNextPlatformV2IdiomTrainingSessionExercise).toHaveBeenCalledTimes(2));
  expect(screen.getByRole("progressbar")).toBe(progress);
  await act(async()=>finish({status:"completed",sessionId:session.sessionId,completedActions:1,requestedTotal:1}));
  await screen.findByText("Session complete");
  expect(screen.getByRole("progressbar")).toBe(progress);
  expect(progress).toHaveAttribute("aria-valuenow","1");
  expect(screen.queryByTestId("training-session-position")).toBeNull();
});


test.each(["face","answer"])("upward audio on %s keeps the exercise and controls steady", async side => {
  vi.mocked(fetchNextPlatformV2IdiomTrainingSessionExercise).mockResolvedValue(candidate);
  vi.mocked(loadIdiomExerciseContent).mockResolvedValue({state:"ready",content:{...content,group:{...content.group,header:{...content.group.header,audio:{audioId:"test-audio",actionId:"play-audio",contentLanguageCode:"nl"}}}}} as never);
  let finish!: (url:string)=>void;
  vi.mocked(resolvePlatformV2Audio).mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const play=vi.fn();
  render(<TrainingInteractionPreferencesProvider userId="gesture" initial={{...defaultTrainingInteractions,audioSwipe:true}}>
    <TrainingIdiomSession userId="user-1" session={session} contentLanguageCode="nl" translationTargetLanguageCode="ru" interfaceLanguage="en" onExit={vi.fn()} onPlayResolvedAudio={play}/>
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
