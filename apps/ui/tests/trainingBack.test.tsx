import React from "react";
import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, expect, test, vi} from "vitest";
import {goBackFrom} from "./support/trainingBack";
import {TrainingCompletion} from "@/components/training/v2/TrainingCompletion";
import {TrainingSessionFrame} from "@/components/training/v2/TrainingSessionSurface";
import {BackLayerScope} from "@/components/navigation/useBackLayer";
import {TrainingSessionChrome} from "@/components/training/v2/TrainingSessionChrome";
import {TrainingKnownChoice} from "@/components/training/v2/TrainingKnownChoice";
import {TrainingExerciseKnownChoice} from "@/components/training/v2/TrainingExerciseKnownChoice";
import {fetchExerciseChoice, saveExerciseChoice} from "@/lib/platform/exerciseChoiceClient";
import {fetchMeaningProgress} from "@/lib/platform/meaningProgressClient";
import {saveTrainingKnownChoice} from "@/lib/platform/trainingKnownChoiceClient";

vi.mock("@/lib/platform/exerciseChoiceClient", () => ({ fetchExerciseChoice: vi.fn(), saveExerciseChoice: vi.fn() }));
vi.mock("@/lib/platform/meaningProgressClient", () => ({ fetchMeaningProgress: vi.fn() }));
vi.mock("@/lib/platform/trainingKnownChoiceClient", () => ({ saveTrainingKnownChoice: vi.fn() }));

afterEach(async () => {
  cleanup();
  await waitFor(() => expect(history.state?.__backLayer).toBeUndefined());
  vi.clearAllMocks();
});

const chrome = {
  interfaceLanguage: "en", scenario: "understanding", mode: "word-to-definition",
  cardFilter: "both", presentation: {kind: "ordinal", position: 1},
} as const;

test.each(["word", "idiom", "translation"] as const)("%s draft consumes Back before the session and never grades", async family => {
  const close = vi.fn();
  const direction = family === "idiom" ? "direct" : "recall";
  vi.mocked(fetchMeaningProgress).mockResolvedValue({
    entryId: "word", headword: "bank", revision: "a".repeat(64), exclusionId: null,
    directions: (["word-to-definition","definition-to-word"] as const).map(cardTypeId => ({
      cardTypeId, stateRevision: "1", knownMarkId: null, knownMarkRevision: null, knownMarkedAt: null,
      phase: "new", presentations: 0, gradedAttempts: 0, lastGrade: null, lastReviewedAt: null,
      nextReviewAt: null, stability: null, difficulty: null,
    })),
  });
  if (family !== "word") {
    vi.mocked(fetchExerciseChoice).mockResolvedValue({
      family, direction, entryId: "word", targetId: "exercise", marks: {}, revision: "a".repeat(64),
    });
  }
  function Session() {
    const [draft, setDraft] = React.useState(true);
    const props = {
      language: "en" as const, contentLanguage: "nl", entryId: "word", sessionId: "session",
      onBack: () => setDraft(false), onAccepted: vi.fn(), originSide: "answer" as const,
    };
    return <>
      <TrainingSessionChrome {...chrome} disabled={draft && family !== "word"} onClose={close} />
      {draft && (family === "word"
        ? <TrainingKnownChoice {...props} headword="bank" definition="een zitmeubel" direction="word-to-definition"/>
        : <TrainingExerciseKnownChoice {...props} family={family} direction={direction} targetId="exercise"
            prompt="prompt" answer="answer" onStarting={vi.fn()} onSuperseded={vi.fn()} />)}
    </>;
  }
  render(<Session />);
  await waitFor(() => expect(screen.getByRole("button", {name: "Next"})).toBeEnabled());
  await goBackFrom(2);
  expect(close).not.toHaveBeenCalled();
  expect(saveTrainingKnownChoice).not.toHaveBeenCalled();
  expect(saveExerciseChoice).not.toHaveBeenCalled();
  expect(history.state?.__backLayer).toBe(1);
  await goBackFrom(1);
  expect(close).toHaveBeenCalledOnce();
});

test("Back cannot exit a session while actions are disabled and works again when ready", async () => {
  const close = vi.fn();
  const view = render(<TrainingSessionChrome {...chrome} disabled onClose={close} />);
  await goBackFrom(1);
  expect(close).not.toHaveBeenCalled();
  view.rerender(<TrainingSessionChrome {...chrome} onClose={close} />);
  await goBackFrom(1);
  expect(close).toHaveBeenCalledOnce();
});

test("an uncertain known mark cannot be cancelled by Back", async () => {
  const onBack = vi.fn();
  vi.mocked(fetchExerciseChoice).mockResolvedValue({
    family: "idiom", direction: "direct", entryId: "word", targetId: "exercise", marks: {}, revision: "a".repeat(64),
  });
  vi.mocked(saveExerciseChoice).mockRejectedValueOnce(new Error("timeout"));
  render(<TrainingExerciseKnownChoice language="ru" contentLanguage="nl" entryId="word" sessionId="session"
    family="idiom" direction="direct" targetId="exercise" prompt="prompt" answer="answer" originSide="face"
    onBack={onBack} onStarting={vi.fn()} onAccepted={vi.fn()} onSuperseded={vi.fn()} />);
  const next = screen.getByRole("button", {name: "Далее"});
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
  await screen.findByRole("alert");
  await goBackFrom(1);
  expect(onBack).not.toHaveBeenCalled();
  expect(saveExerciseChoice).toHaveBeenCalledOnce();
});

test("switching tabs hides the session step without closing it", async () => {
  const close = vi.fn();
  const view = (visible: boolean) => <BackLayerScope enabled={visible}>
    <TrainingSessionChrome {...chrome} onClose={close} />
  </BackLayerScope>;
  const {rerender} = render(view(true));
  await waitFor(() => expect(history.state?.__backLayer).toBe(1));
  rerender(view(false));
  await waitFor(() => expect(history.state?.__backLayer).toBeUndefined());
  expect(close).not.toHaveBeenCalled();
  rerender(view(true));
  await goBackFrom(1);
  expect(close).toHaveBeenCalledOnce();
});

test("browser Back exits the completed word session without starting or editing another session", async () => {
  const close = vi.fn(), restart = vi.fn(), edit = vi.fn();
  render(<TrainingSessionFrame chrome={{...chrome, onClose: close}}>
    <TrainingCompletion interfaceLanguage="en" completedCount={7} onExit={close} onRestart={restart} onEdit={edit} />
  </TrainingSessionFrame>);
  expect(screen.getByText("Session complete")).toBeVisible();
  await goBackFrom(1);
  expect(close).toHaveBeenCalledOnce();
  expect(restart).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
});
