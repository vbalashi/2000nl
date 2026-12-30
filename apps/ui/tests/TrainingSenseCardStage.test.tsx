import React from "react";
import {TrainingInteractionPreferencesProvider,defaultTrainingInteractions} from "@/components/practice/ui/TrainingInteractionPreferences";
import {TrainingCardAnswerHeader} from "@/components/training/v2/TrainingCardTemplates";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { TrainingSenseCardStage as TrainingSenseCardStageView } from "@/components/training/v2/TrainingSenseCardStage";
import { buildTrainingSenseCardModel } from "@/components/training/v2/trainingSenseCardModel";
import {
  singleSenseEntry,
  singleSenseGroup,
} from "./platformV2TrainingFixture";
import {
  goedEntry,
  goedGroup,
  nodigEntry,
  nodigGroup,
} from "./platformV2IdiomHierarchyFixture";

function TrainingSenseCardStage(
  props: Omit<
    React.ComponentProps<typeof TrainingSenseCardStageView>,
    "side" | "onSideChange"
  >,
) {
  const identity = props.model.entryId;
  const [presentation, setPresentation] = React.useState<{
    identity: string;
    side: "face" | "answer";
  }>(() => ({ identity, side: "face" }));
  const side = presentation.identity === identity ? presentation.side : "face";
  return (
    <TrainingSenseCardStageView
      {...props}
      side={side}
      onSideChange={(nextSide) =>
        setPresentation({ identity, side: nextSide })
      }
    />
  );
}

describe("TrainingSenseCardStage", () => {
  test("uses the first same-sense example across nested and root content, excluding idiom examples", () => {
    const [definition, example] = singleSenseEntry.contentNodes;
    const model = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: {
        ...singleSenseEntry,
        contentNodes: [
          definition,
          { ...definition, contentNodeId: "usage", kind: "usage-pattern", parentContentNodeId: definition.contentNodeId, order: 1 },
          { ...definition, contentNodeId: "idiom", kind: "idiom", order: 2 },
          { ...example, contentNodeId: "idiom-example", parentContentNodeId: "idiom", order: 3 },
          { ...example, contentNodeId: "nested-example", parentContentNodeId: "usage", order: 4, text: "Nested sense example" },
          { ...example, order: 5 },
        ],
      },
      interfaceLanguage: "en",
    });
    expect(model.meaningExamples?.map(node => node.contentNodeId)).toEqual(["nested-example", example.contentNodeId]);
    render(<TrainingSenseCardStage model={model} mode="word-to-definition" interfaceLanguage="en"
      onAction={vi.fn()} onOpenDetails={vi.fn()} />);
    expect(screen.getByText("Nested sense example")).toBeVisible();
    expect(screen.queryByText(example.text)).not.toBeInTheDocument();
  });

  test("reveals usage content when no definition or ordinary example is available", () => {
    const model = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: {
        ...singleSenseEntry,
        contentNodes: [{ ...singleSenseEntry.contentNodes[0], kind: "usage-pattern", text: "can only be used here" }],
      },
      interfaceLanguage: "en",
    });
    render(<TrainingSenseCardStage model={model} mode="word-to-definition" interfaceLanguage="en"
      onAction={vi.fn()} onOpenDetails={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    expect(screen.getByText("can only be used here")).toBeVisible();
    expect(screen.getByRole("button", { name: "Word details" })).toBeVisible();
  });

  test("presents form practice and exact relation targets on the revealed answer", () => {
    const model = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: {
        ...singleSenseEntry,
        wordDetails: {
          entryId: singleSenseEntry.entryId,
          lexicalRelations: [], labels: [], grammarNotes: [], usageNotes: [],
          pronunciationNotes: [], forms: [], references: [],
          lexical: {
            unitHeadword: "bank",
            referenceOnly: false,
            variants: [{ condition: "unit", label: "", forms: { plural: ["banken"] }, excludedExercises: [] }],
            relations: [{ kind: "related", text: "spaarbank", targetEntryId: "exact", targetHeadwordGroupId: "group-exact" }],
          },
        },
      },
      interfaceLanguage: "en",
    });
    const onFollowLexicalRelation = vi.fn();
    const onAction = vi.fn();
    render(<TrainingSenseCardStage model={model} mode="word-to-definition" contentLanguage="nl"
      interfaceLanguage="en" onAction={onAction} onFollowLexicalRelation={onFollowLexicalRelation} />);
    expect(screen.queryByText("Forms and variants")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    expect(screen.getByText("Forms and variants")).toBeVisible();
    expect(screen.getByRole("button", { name: "Practice forms" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "spaarbank" }));
    expect(onFollowLexicalRelation).toHaveBeenCalledWith({
      text: "spaarbank", targetEntryId: "exact", targetHeadwordGroupId: "group-exact",
    });
    expect(onAction).not.toHaveBeenCalled();
  });

  test("accepts the first rating during reveal animation and blocks it while saving", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({left:0,top:0,width:300,height:400} as DOMRect);
    const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
    Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: () => ({onfinish:null, oncancel:null, cancel:vi.fn()}) });
    try {
      const model = buildTrainingSenseCardModel({group: singleSenseGroup, entry: singleSenseEntry, interfaceLanguage: "en"});
      const onAction = vi.fn();
      function Card() {
        const [busy, setBusy] = React.useState(false);
        return <TrainingInteractionPreferencesProvider userId="animation-test" initial={{...defaultTrainingInteractions, animation:true}}><TrainingSenseCardStage model={model} mode="word-to-definition" interfaceLanguage="en" busy={busy} onAction={(action)=>{onAction(action);setBusy(true);}} /></TrainingInteractionPreferencesProvider>;
      }
      render(<Card />); fireEvent.click(screen.getByRole("button", {name:"Show answer"}));
      expect(screen.getByTestId("training-answer-scroll")).toHaveAttribute("data-motion", "enabled");
      const good=screen.getByRole("button", {name:"Good"}); expect(good).toBeEnabled(); fireEvent.click(good);
      expect(onAction).toHaveBeenCalledOnce(); expect(good).toBeDisabled(); fireEvent.click(good); expect(onAction).toHaveBeenCalledOnce();
    } finally {
      vi.restoreAllMocks();
      if (previous) Object.defineProperty(HTMLElement.prototype, "animate", previous); else delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
    }
  });
  test("direct word front shows the same localized POS as the answer", () => {
    const model = buildTrainingSenseCardModel({group: singleSenseGroup, entry: singleSenseEntry, interfaceLanguage: "en"});
    render(<TrainingSenseCardStage model={model} mode="word-to-definition" interfaceLanguage="en" onAction={vi.fn()} onPlayAudio={vi.fn()}/>);
    const pos = screen.getByTestId("training-face-part-of-speech");
    expect(pos).toHaveTextContent(model.partOfSpeech!);
    fireEvent.click(screen.getByRole("button", {name: "Show answer"}));
    expect(screen.getByText(model.partOfSpeech!)).toBeVisible();
  });
  test("answer metadata omits repetition counters", () => {
    const model = buildTrainingSenseCardModel({group: singleSenseGroup, entry: singleSenseEntry, interfaceLanguage: "en"});
    model.repeatCount = 3;
    render(<TrainingSenseCardStage model={model} mode="word-to-definition" interfaceLanguage="en" onAction={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", {name: "Show answer"}));
    expect(screen.queryByLabelText("3×")).not.toBeInTheDocument();
  });
  test("answer reading is keyboard reachable and Space does not turn it back over", () => {
    const model = buildTrainingSenseCardModel({ group: singleSenseGroup,
      entry: singleSenseEntry, interfaceLanguage: "en" });
    render(<TrainingSenseCardStage model={model} mode="word-to-definition"
      interfaceLanguage="en" onAction={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    const reading = screen.getByTestId("training-answer-scroll");
    expect(reading).toHaveAttribute("role", "region");
    expect(reading).toHaveAttribute("tabindex", "0");
    expect(reading.getAttribute("aria-label")).toBeTruthy();
    reading.focus();
    fireEvent.keyDown(reading, { key: " " });
    expect(screen.getByTestId("training-sense-card-stage")).toHaveAttribute("data-side", "answer");
  });
  test("approved presentation rates through the shared controls and dispatches the owning capability", () => {
    try {
      const model = buildTrainingSenseCardModel({
        group: singleSenseGroup,
        entry: singleSenseEntry,
        interfaceLanguage: "en",
      });
      const onAction = vi.fn();
      render(<TrainingSenseCardStage model={model} mode="word-to-definition"
        interfaceLanguage="en" onAction={onAction} />);
      fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
      expect(screen.getByTestId("training-sense-card-stage"))
        .toHaveAttribute("data-visual-spec", "training-approved-v1");
      const grid = screen.getByTestId("training-review-grid");
      const buttons = Array.from(grid.querySelectorAll("button[data-rating]"));
      expect(buttons.map((button) => button.getAttribute("data-rating"))).toEqual(["Again", "Hard", "Good", "Easy"]);
      expect(buttons.every((button) => !button.className.includes("slate"))).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Hard" }));
      expect(onAction).toHaveBeenLastCalledWith(expect.objectContaining({ reviewResult: "hard" }));
      fireEvent.click(screen.getByRole("button", { name: "Again" }));
      expect(onAction).toHaveBeenLastCalledWith(expect.objectContaining({ reviewResult: "fail" }));
    } finally {
      vi.unstubAllEnvs();
    }
  });
  test("context presentation keeps the normal actions and shows only the latched example", () => {
    const base = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "en",
    });
    const model = {
      ...base,
      entryTranslation: "слово",
      definitions: base.definitions.map(item => ({ ...item, translation: "Перевод определения." })),
      examples: [
        { contentNodeId: "selected", parentContentNodeId: null, kind: "example" as const,
          text: "Ik ken dit woord.", translation: "Я знаю это слово.", children: [] },
        { contentNodeId: "sibling", parentContentNodeId: null, kind: "example" as const,
          text: "Another sentence.", translation: "Другое предложение.", children: [] },
      ],
    };
    const onHintOpened = vi.fn();
    render(<TrainingSenseCardStage model={model} mode="definition-to-word"
      interfaceLanguage="en" onAction={vi.fn()}
      onHintOpened={onHintOpened}
      contextPrompt={{ text: "Я знаю это слово.", sourceText: "Ik ken dit woord.", contentNodeId: "selected", sourceTextFingerprint: "selected-fingerprint" }} />);
    expect(screen.getByTestId("reverse-prompt")).toHaveTextContent("Я знаю это слово.");
    expect(screen.getByText("Recall the word for")).toBeInTheDocument();
    expect(screen.getByTestId("training-face-part-of-speech")).toHaveTextContent("noun");
    expect(screen.getByTestId("training-face-recall-target")).toHaveTextContent("слово");
    expect(screen.getByTestId("reverse-prompt").children).toHaveLength(0);
    expect(screen.queryByText(model.headword)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show hint" }));
    expect(screen.getByText("het lichaamsdeel met een palm en vijf vingers")).toBeInTheDocument();
    expect(onHintOpened).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    expect(screen.getByText("het lichaamsdeel met een palm en vijf vingers")).toBeInTheDocument();
    expect(screen.getByText("Ik ken dit woord.")).toBeInTheDocument();
    expect(screen.getAllByText("Я знаю это слово.")).toHaveLength(1);
    expect(screen.getByTestId("entry-translation")).toHaveTextContent("слово");
    const headwordTranslation = screen.getByTestId("entry-translation");
    const definitionTranslation = screen.getByText("Перевод определения.");
    const exampleTranslation = screen.getByText("Я знаю это слово.");
    for (const node of [headwordTranslation, definitionTranslation, exampleTranslation]) {
      expect(node.closest('[aria-hidden]')).toHaveAttribute("aria-hidden", "false");
    }
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    for (const node of [headwordTranslation, definitionTranslation, exampleTranslation]) {
      expect(node.closest('[aria-hidden]')).toHaveAttribute("aria-hidden", "true");
    }
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    for (const node of [headwordTranslation, definitionTranslation, exampleTranslation]) {
      expect(node.closest('[aria-hidden]')).toHaveAttribute("aria-hidden", "false");
    }
    expect(screen.queryByText("Another sentence.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Good" })).toBeInTheDocument();
  });

  test("context preparation supplies a fresh recall target when the card snapshot has none", () => {
    const model = { ...buildTrainingSenseCardModel({ group: singleSenseGroup, entry: singleSenseEntry, interfaceLanguage: "en" }), entryTranslation: undefined };
    render(<TrainingSenseCardStage model={model} mode="definition-to-word" interfaceLanguage="en" onAction={vi.fn()}
      contextPrompt={{ recallTarget: "передумать", text: "я не пойду с тобой; я передумал", sourceText: "ik blijf toch thuis; mijn plan is veranderd", contentNodeId: "selected", sourceTextFingerprint: "fingerprint" }} />);
    expect(screen.getByTestId("training-face-recall-target")).toHaveTextContent("передумать");
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    expect(screen.getByTestId("entry-translation")).toHaveTextContent("передумать");
    expect(screen.getByTestId("entry-translation").closest('[aria-hidden]')).toHaveAttribute("aria-hidden", "false");
  });

  test("renders two nodig idioms and the goed expression hierarchy", () => {
    const nodigModel = buildTrainingSenseCardModel({
      group: nodigGroup,
      entry: nodigEntry,
      interfaceLanguage: "en",
    });
    const { container, rerender } = render(
      <TrainingSenseCardStage
        model={nodigModel}
        mode="word-to-definition"
        interfaceLanguage="en"
        onAction={vi.fn()}
      />,
    );
    expect(screen.getByTestId("training-face-part-of-speech")).toHaveTextContent(nodigModel.partOfSpeech!);
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));

    const nodigIdioms = container.querySelector('[data-section="expressions"]');
    expect(nodigIdioms).toBeInTheDocument();
    expect(nodigIdioms?.querySelector("h3")).toHaveTextContent("Expressions");
    expect(nodigIdioms?.querySelectorAll('[data-content-kind="idiom"]')).toHaveLength(2);
    expect(
      nodigIdioms?.querySelectorAll('[data-content-kind="idiom-explanation"]'),
    ).toHaveLength(2);

    const goedModel = buildTrainingSenseCardModel({
      group: goedGroup,
      entry: goedEntry,
      interfaceLanguage: "en",
    });
    const onAction = vi.fn();
    rerender(
      <TrainingSenseCardStage
        model={goedModel}
        mode="word-to-definition"
        interfaceLanguage="en"
        onAction={onAction}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));

    const expression = container.querySelector('[data-content-node-id="idiom-goed"]');
    const explanation = container.querySelector(
      '[data-content-node-id="idiom-explanation-goed"]',
    );
    const example = container.querySelector(
      '[data-content-node-id="idiom-example-goed"]',
    );
    expect(expression).toContainElement(explanation as HTMLElement);
    expect(expression).toContainElement(example as HTMLElement);
    expect(expression).toHaveAttribute("data-content-kind", "idiom");
    expect(explanation).toHaveAttribute("data-content-kind", "idiom-explanation");
    expect(example).toHaveAttribute("data-content-kind", "example");
    expect(screen.queryByRole("button", { name: /Report:/ })).not.toBeInTheDocument();
    expect(onAction).not.toHaveBeenCalled();
  });
  test("keeps the Face audio control in the approved upper-right corner away from long headwords", () => {
    const baseModel = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "en",
    });
    render(
      <TrainingSenseCardStage
        model={{
          ...baseModel,
          headword: "ar·beids·on·ge·schikt·heids·ver·ze·ke·ring",
        }}
        mode="word-to-definition"
        interfaceLanguage="en"
        onPlayAudio={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    const corner = screen.getByTestId("training-card-audio-corner");
    expect(corner).toContainElement(screen.getByRole("button", { name: "Play audio" }));
    expect(corner.closest("header")).not.toBeNull();
    expect(screen.getByTestId("sense-card-headword-lockup")).not.toContainElement(
      screen.getByRole("button", { name: "Play audio" }),
    );
  });

  test("uses the approved mobile Face and Answer geometry without visible key-hint chrome", () => {
    const model = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "en",
    });

    const openDetails = vi.fn();
    render(
      <TrainingSenseCardStage
        model={model}
        mode="word-to-definition"
        interfaceLanguage="en"
        onPlayAudio={vi.fn()}
        onOpenDetails={openDetails}
        reportAction={<button type="button">Report</button>}
        onAction={vi.fn()}
      />,
    );

    const stage = screen.getByTestId("training-sense-card-stage");
    const shell = screen.getByTestId("training-sense-card-shell");
    const faceDock = screen.getByTestId("training-sense-card-dock");
    const showAnswer = screen.getByRole("button", { name: "Show answer" });

    expect(stage).toHaveAttribute("data-visual-spec", "training-approved-v1");
    expect(shell).toBeInTheDocument();
    expect(faceDock).toContainElement(screen.getByRole("button", { name: "Report" }));
    expect(faceDock).toContainElement(screen.getByRole("button", { name: "Mark as known" }));
    expect(screen.queryByText("Space")).not.toBeInTheDocument();

    expect(screen.queryByRole("button", { name: "Full article" })).not.toBeInTheDocument();
    fireEvent.click(showAnswer);
    fireEvent.click(screen.getByRole("button", { name: "Full article" }));
    expect(openDetails).toHaveBeenCalledOnce();

    const answerActions = screen.getByTestId("training-answer-header-actions");
    expect(answerActions).toContainElement(screen.getByRole("button", { name: "Play audio" }));
    expect(screen.queryByRole("button", { name: "Word details" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Full article" })).toHaveAttribute("data-onboarding", "details");
    expect(screen.queryByTestId("training-card-audio-corner")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Again" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Easy" })).toBeInTheDocument();
  });

  test.each(["word-to-definition", "definition-to-word"] as const)("keeps one article opener for %s", (mode) => {
    const model = buildTrainingSenseCardModel({ group: singleSenseGroup, entry: singleSenseEntry, interfaceLanguage: "en" });
    const open = vi.fn();
    render(<TrainingSenseCardStage model={model} mode={mode} interfaceLanguage="en" onOpenDetails={open} onAction={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Full article" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    expect(screen.queryByRole("button", { name: "Word details" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Full article" }));
    expect(open).toHaveBeenCalledOnce();
  });

  test.each(["listen-recognize", "word-to-definition", "definition-to-word"] as const)("uses the full article for context recall and the upper opener for other modes (%s)", (mode) => {
    const model = buildTrainingSenseCardModel({ group: singleSenseGroup, entry: singleSenseEntry, interfaceLanguage: "en" });
    const open = vi.fn();
    render(<TrainingSenseCardStage model={model} mode={mode} contextPrompt={mode !== "listen-recognize" ? {recallTarget:"bank",text:"A bench",sourceText:"Een bank",contentNodeId:"context",sourceTextFingerprint:"test"} : undefined} interfaceLanguage="en" onOpenDetails={open} onAction={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    const recall = mode === "definition-to-word";
    expect(screen.queryByRole("button", { name: recall ? "Word details" : "Full article" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: recall ? "Full article" : "Word details" }));
    expect(open).toHaveBeenCalledOnce();
  });

  test("uses the product icon library for every visible redesign control", () => {
    const model = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "en",
    });
    const { container } = render(
      <TrainingSenseCardStage
        model={model}
        mode="word-to-definition"
        interfaceLanguage="en"
        onPlayAudio={vi.fn()}
        onOpenDetails={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    expect(container.querySelectorAll("svg:not(.lucide)")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    expect(container.querySelectorAll("svg:not(.lucide)")).toHaveLength(0);
    expect(container.querySelectorAll("svg.lucide").length).toBeGreaterThan(0);
  });
  test("renders Report as an actionable, keyboard-focusable button", () => {
    const baseModel = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "en",
    });
    const onAction = vi.fn();
    const onReport = vi.fn();

    render(
      <TrainingSenseCardStage
        model={baseModel}
        mode="word-to-definition"
        interfaceLanguage="en"
        reportAction={<button type="button" onClick={onReport} className="hover:bg-slate-100 focus-visible:ring-2">Report</button>}
        onAction={onAction}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    const report = screen.getByRole("button", { name: "Report" });
    expect(report.tagName).toBe("BUTTON");
    expect(report).toHaveClass("hover:bg-slate-100");
    expect(report).toHaveClass("focus-visible:ring-2");
    report.focus();
    expect(report).toHaveFocus();
    fireEvent.click(report);
    expect(onReport).toHaveBeenCalledOnce();
    expect(onAction).not.toHaveBeenCalled();
  });

  test("keeps one exact sense hidden on Face, shows source context, then reveals Answer actions", () => {
    const onPlayAudio = vi.fn();
    const onAction = vi.fn();
    const baseModel = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "nl",
    });
    const model = {
      ...baseModel,
      definitions: [
        ...baseModel.definitions,
        {
          contentNodeId: "usage-pattern-1",
          parentContentNodeId: null,
          kind: "usage-pattern" as const,
          text: "iemand de hand geven",
          translation: "to shake someone's hand",
          children: [],
        },
      ],
      examples: [
        ...baseModel.examples,
        {
          contentNodeId: "idiom-1",
          parentContentNodeId: null,
          kind: "idiom" as const,
          text: "door de bank genomen",
          translation: "on average",
          children: [],
        },
      ],
    };

    const { container } = render(
      <TrainingSenseCardStage
        model={model}
        mode="word-to-definition"
        interfaceLanguage="nl"
        onPlayAudio={onPlayAudio}
        onAction={onAction}
      />,
    );

    expect(screen.getByRole("heading", { name: "hand" })).toBeInTheDocument();
    expect(screen.queryByText("Wat betekent dit woord?")).not.toBeInTheDocument();
    const headword = screen.getByRole("heading", { name: "hand" });
    const faceAudio = screen.getByRole("button", { name: "Afspelen" });
    expect(faceAudio).toBeInTheDocument();
    expect(screen.getByTestId("training-card-audio-corner")).toContainElement(
      faceAudio,
    );
    expect(
      headword.closest("[data-testid='sense-card-headword-lockup']"),
    ).not.toContainElement(faceAudio);
    expect(screen.queryByRole("button", { name: "Vertalen" })).not.toBeInTheDocument();
    const faceShell = screen.getByTestId("training-sense-card-shell");
    expect(faceShell.className).toContain("flex-1");
    expect(faceShell.className).not.toContain("max-h-[500px]");
    const dock = screen.getByTestId("training-sense-card-dock");
    expect(dock.className).toContain("shrink-0");
    expect(dock.className).toContain("h-[76px]");
    expect(screen.getByRole("button", { name: "Antwoord tonen" })).toBeInTheDocument();
    expect(screen.getByText(model.definitions[0].text).closest('[aria-hidden=true]')).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: "Goed" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Afspelen" }));
    expect(onPlayAudio).toHaveBeenCalledTimes(1);

    expect(screen.queryByRole("button", {name:"Hint tonen"})).toBeNull();
    const hint = screen.getByText(model.examples[0].text).closest("section");
    expect(hint).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Kaartinhoud" })).toContainElement(hint);
    expect(screen.getByText(model.definitions[0].text).closest('[aria-hidden=true]')).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Antwoord tonen" }));
    expect(screen.getByTestId("training-sense-card-shell")).toBe(faceShell);
    expect(screen.getByText(model.definitions[0].text)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Goed" })).toBeInTheDocument();
    expect(screen.getByText("2K")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Melden" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Hoe goed ken je deze betekenis?"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Hoe goed ken je deze betekenis?" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Goed" })).toBeInTheDocument();
    expect(screen.queryByText("Betekenis")).not.toBeInTheDocument();
    expect(
      container.querySelector(
        '[data-section="examples"] svg',
      ),
    ).toBeInTheDocument();
    const usageSection = container.querySelector('[data-section="usage"]');
    const examplesSection = container.querySelector(
      '[data-section="examples"]',
    );
    const idiomsSection = container.querySelector('[data-section="expressions"]');
    expect(usageSection).toBeInTheDocument();
    expect(
      usageSection?.querySelector('h3 svg'),
    ).toBeInTheDocument();
    expect(
      (examplesSection as Element).compareDocumentPosition(
        usageSection as Node,
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(idiomsSection).toBeInTheDocument();
    expect(
      idiomsSection?.querySelector('h3 svg'),
    ).toBeInTheDocument();
    expect(
      (examplesSection as Element).compareDocumentPosition(
        idiomsSection as Node,
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Vertalen" }));
    expect(screen.queryByText(model.definitions[0].translation!)).toBeNull();
    expect(
      screen.getByText(model.examples[0].translation!),
    ).toBeInTheDocument();
    expect(
      container.querySelectorAll('[data-content-translation="true"]'),
    ).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: "Goed" }));
    expect(onAction).toHaveBeenCalledWith(model.reviewCapabilities[2]);
  });

  test("keeps translation off the Face while retaining audio there", () => {
    const baseModel = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "en",
    });
    const model = {
      ...baseModel,
      requestTranslationCapability: {
        actionId: "request-translation" as const,
        elementId: "sense-card.translation.request",
        messageKey: "senseCard.translation.request",
        target: {
          kind: "entry" as const,
          entryId: "entry-1",
          contentRevision: "revision-1",
        },
        targetLanguageCode: "en",
      },
    };
    render(
      <TrainingSenseCardStage
        model={model}
        mode="word-to-definition"
        interfaceLanguage="en"
        onPlayAudio={vi.fn()}
        onAction={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Play audio" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Translate" })).not.toBeInTheDocument();
  });

  test("reveals a requested translation as soon as the refreshed model arrives", () => {
    const translatedModel = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "en",
    });
    const requestTranslationCapability = {
      actionId: "request-translation" as const,
      elementId: "sense-card.translation.request",
      messageKey: "senseCard.translation.request",
      target: {
        kind: "entry" as const,
        entryId: translatedModel.entryId,
        contentRevision: "revision-1",
      },
      targetLanguageCode: "en",
    };
    const pendingModel = {
      ...translatedModel,
      entryTranslation: undefined,
      definitions: translatedModel.definitions.map((item) => ({
        ...item,
        translation: undefined,
      })),
      examples: translatedModel.examples.map((item) => ({
        ...item,
        translation: undefined,
      })),
      requestTranslationCapability,
    };
    const onAction = vi.fn();
    const { rerender } = render(
      <TrainingSenseCardStage
        model={pendingModel}
        mode="word-to-definition"
        interfaceLanguage="en"
        onAction={onAction}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    expect(onAction).toHaveBeenCalledWith(requestTranslationCapability);

    rerender(
      <TrainingSenseCardStage
        model={{ ...translatedModel, requestTranslationCapability }}
        mode="word-to-definition"
        interfaceLanguage="en"
        onAction={onAction}
      />,
    );
    expect(screen.getByTestId("entry-translation")).toHaveTextContent(
      translatedModel.entryTranslation!,
    );
  });

  test("renders the canonical headword instead of pronunciation metadata", () => {
    const model = buildTrainingSenseCardModel({
      group: {
        ...singleSenseGroup,
        header: {
          ...singleSenseGroup.header,
          text: "record",
          displayPronunciation: "re·ˈcord",
          pronunciation: "[rəkoːr]",
        },
      },
      entry: singleSenseEntry,
      interfaceLanguage: "en",
    });

    expect(model.headword).toBe("re·ˈcord");
  });

  test("keeps reverse Face quiet and offers headword audio after reveal", () => {
    const model = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "nl",
    });
    const onPlayAudio = vi.fn();

    render(
      <TrainingSenseCardStage
        model={model}
        mode="definition-to-word"
        interfaceLanguage="nl"
        onPlayAudio={onPlayAudio}
        onAction={vi.fn()}
      />,
    );

    expect(screen.getByTestId("reverse-prompt")).toHaveTextContent(
      model.definitions[0].text,
    );
    expect(
      screen.queryByText("Welk woord hoort bij deze betekenis?"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Afspelen" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Vertalen" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: model.headword }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Antwoord tonen" }));
    expect(
      screen.getByRole("heading", { name: model.headword }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Afspelen" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Afspelen" }));
    expect(onPlayAudio).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Goed" })).toBeInTheDocument();
  });

  test("does not offer a Face translation toggle when only answer content is translated", () => {
    const baseModel = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "nl",
    });
    const { entryTranslation: _entryTranslation, ...model } = baseModel;

    render(
      <TrainingSenseCardStage
        model={model}
        mode="word-to-definition"
        interfaceLanguage="nl"
        onAction={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Vertalen" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Antwoord tonen" }));
    expect(screen.getByRole("button", { name: "Vertalen" })).toBeInTheDocument();
  });

  test("uses the actual definition for reverse mode and routes review hotkeys through V2 capabilities", () => {
    const onAction = vi.fn();
    const baseModel = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "nl",
    });
    const actualDefinition = baseModel.definitions.find(
      (item) => item.kind === "definition",
    )!;
    const model = {
      ...baseModel,
      definitions: [
        {
          contentNodeId: "usage-before-definition",
          parentContentNodeId: null,
          kind: "usage-pattern" as const,
          text: "iemand geeft iemand een hand",
          children: [],
        },
        ...baseModel.definitions,
      ],
    };

    render(
      <TrainingSenseCardStage
        model={model}
        mode="definition-to-word"
        interfaceLanguage="nl"
        onAction={onAction}
      />,
    );

    expect(screen.getByTestId("reverse-prompt")).toHaveTextContent(
      actualDefinition.text,
    );
    const stage = screen.getByTestId("training-sense-card-stage");
    stage.focus();
    fireEvent.keyDown(stage, { key: " " });
    expect(
      screen.getByRole("heading", { name: model.headword }),
    ).toBeInTheDocument();
    fireEvent.keyDown(stage, { key: " " });
    expect(
      screen.getByRole("heading", { name: model.headword }),
    ).toBeInTheDocument();
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "k" });
    expect(onAction).toHaveBeenCalledWith(model.reviewCapabilities[2]);
  });

  test("uses Space to reveal and preserves native non-rating actions on the answer", () => {
    const onAction = vi.fn();
    const onReport = vi.fn();
    const model = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "en",
    });

    render(
      <TrainingSenseCardStage
        model={model}
        mode="word-to-definition"
        interfaceLanguage="en"
        onPlayAudio={vi.fn()}
        onOpenDetails={vi.fn()}
        reportAction={
          <button type="button" onClick={onReport}>
            Report
          </button>
        }
        onAction={onAction}
      />,
    );

    const stage = screen.getByTestId("training-sense-card-stage");
    expect(fireEvent.keyDown(stage, { key: " " })).toBe(false);
    expect(stage).toHaveAttribute("data-side", "answer");
    for (const name of [
      "Play audio",
      "Full article",
      "Report",
      "Mark as known",
    ]) {
      const control = screen.getByRole("button", { name });
      expect(fireEvent.keyDown(control, { key: " " })).toBe(true);
    }
    expect(fireEvent.keyDown(screen.getByRole("button", { name: "Good" }), { key: " " })).toBe(false);
    expect(stage).toHaveAttribute("data-side", "answer");
    expect(onAction).not.toHaveBeenCalled();
  });

  test("keeps modified Space and controls outside the card native", () => {
    const model = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "nl",
    });

    render(
      <>
        <button type="button">Outside action</button>
        <TrainingSenseCardStage
          model={model}
          mode="word-to-definition"
          interfaceLanguage="nl"
          onAction={vi.fn()}
        />
      </>,
    );

    const stage = screen.getByTestId("training-sense-card-stage");
    fireEvent.keyDown(stage, { key: " ", shiftKey: true });
    expect(stage).toHaveAttribute("data-side", "face");

    const outside = screen.getByRole("button", { name: "Outside action" });
    outside.focus();
    fireEvent.keyDown(outside, { key: " " });
    expect(stage).toHaveAttribute("data-side", "face");
  });

  test("moves focus to the learn action when a first-encounter answer has no review prompt", async () => {
    const baseModel = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "nl",
    });
    const model = {
      ...baseModel,
      learnCapability: {
        actionId: "start-learning" as const,
        elementId: "sense-card.learn.start",
        messageKey: "senseCard.learning.start",
        target: {
          kind: "sense-card" as const,
          entryId: baseModel.entryId,
          cardTypeId: "word-to-definition" as const,
          stateRevision: "state-new",
        },
      },
      reviewCapabilities: [],
    };

    render(
      <TrainingSenseCardStage
        model={model}
        mode="word-to-definition"
        interfaceLanguage="nl"
        onAction={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Antwoord tonen" }));
    const learn = screen.getByRole("button", { name: "Leren" });
    await waitFor(() => expect(learn).toHaveFocus());
  });

  test("adds scroll fades and transfers continuation focus to review at the end", async () => {
    const model = buildTrainingSenseCardModel({
      group: singleSenseGroup,
      entry: singleSenseEntry,
      interfaceLanguage: "nl",
    });

    render(
      <TrainingSenseCardStage
        model={model}
        mode="word-to-definition"
        interfaceLanguage="nl"
        onAction={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Antwoord tonen" }));
    const scroll = screen.getByTestId("training-answer-scroll");
    Object.defineProperty(scroll, "clientHeight", {
      value: 120,
      configurable: true,
    });
    Object.defineProperty(scroll, "scrollHeight", {
      value: 480,
      configurable: true,
    });
    Object.defineProperty(scroll, "scrollTop", {
      value: 0,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(scroll, "scrollBy", {
      value: vi.fn(),
      configurable: true,
    });
    fireEvent.scroll(scroll);

    expect(scroll).toHaveAttribute("data-scroll-top", "clear");
    expect(scroll).toHaveAttribute("data-scroll-bottom", "faded");
    expect(
      screen.getByRole("button", { name: "Meer kaartinhoud tonen" }),
    ).toBeInTheDocument();

    const more = screen.getByRole("button", {
      name: "Meer kaartinhoud tonen",
    });
    more.focus();
    fireEvent.click(more);
    expect(scroll.scrollBy).toHaveBeenCalled();

    scroll.scrollTop = 360;
    fireEvent.scroll(scroll);
    expect(scroll).toHaveAttribute("data-scroll-top", "faded");
    expect(scroll).toHaveAttribute("data-scroll-bottom", "clear");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Opnieuw" })).toHaveFocus(),
    );
  });
});

test("approved answer keeps the unavailable translation button visible without dispatching",()=>{
 try {
 const toggle=vi.fn();render(<TrainingCardAnswerHeader model={{headword:"aandoen",repeatCount:0,definitions:[],examples:[]}} translationVisible={false} translationAvailable={false} translationLabel="Translation is off. Choose a translation language in Settings." audioLabel="Play" moreLabel="More" busy={false} onToggleTranslation={toggle}/>);
 const button=screen.getByRole("button",{name:"Translation is off. Choose a translation language in Settings."});
 expect(button).toBeDisabled();fireEvent.click(button);expect(toggle).not.toHaveBeenCalled();
 } finally {vi.unstubAllEnvs();}
});

test("direct and reverse sides share the account syllable display",async()=>{
 const model=buildTrainingSenseCardModel({group:{...singleSenseGroup,header:{...singleSenseGroup.header,text:"maken",displayPronunciation:"má·ken"}},entry:singleSenseEntry,interfaceLanguage:"en"});
 const repository={load:vi.fn(),save:vi.fn().mockResolvedValue(undefined)};
 const initial={...defaultTrainingInteractions,animation:false,syllableDoubleTap:true};
 const view=(mode:"word-to-definition"|"definition-to-word")=><TrainingInteractionPreferencesProvider userId="owner" initial={initial} repository={repository}><TrainingSenseCardStage key={mode} model={model} mode={mode} interfaceLanguage="en" onAction={vi.fn()}/></TrainingInteractionPreferencesProvider>;
 const {rerender}=render(view("word-to-definition"));
 expect(screen.getByRole('button',{name:'maken'})).toHaveTextContent('maken');
 fireEvent.doubleClick(screen.getByRole('button',{name:'maken'}));
 fireEvent.click(screen.getByRole('button',{name:'Show answer'}));
 expect(screen.getByRole('button',{name:'maken'})).toHaveTextContent('má·ken');
 await waitFor(()=>expect(repository.save).toHaveBeenCalledOnce());
 rerender(view("definition-to-word"));fireEvent.click(screen.getByRole('button',{name:'Show answer'}));
 expect(screen.getByRole('button',{name:'maken'})).toHaveTextContent('má·ken');
 fireEvent.doubleClick(screen.getByRole('button',{name:'maken'}));
 expect(screen.getByRole('button',{name:'maken'})).toHaveTextContent('maken');
 await waitFor(()=>expect(repository.save).toHaveBeenCalledTimes(2));
});

test('upward audio gesture uses the word player on Face and Answer',()=>{
 const onPlayAudio=vi.fn();
 const model=buildTrainingSenseCardModel({group:singleSenseGroup,entry:singleSenseEntry,interfaceLanguage:'en'});
 render(<TrainingInteractionPreferencesProvider userId="owner" initial={{...defaultTrainingInteractions,audioSwipe:true}}><TrainingSenseCardStage model={model} mode="word-to-definition" interfaceLanguage="en" onAction={vi.fn()} onPlayAudio={onPlayAudio}/></TrainingInteractionPreferencesProvider>);
 const swipe=()=>{const shell=screen.getByTestId('training-sense-card-shell');fireEvent.touchStart(shell,{touches:[{clientX:100,clientY:200}]});fireEvent.touchMove(shell,{touches:[{clientX:100,clientY:140}]});fireEvent.touchEnd(shell,{touches:[],changedTouches:[{clientX:100,clientY:140}]});};
 swipe();expect(onPlayAudio).toHaveBeenCalledOnce();
 fireEvent.click(screen.getByRole('button',{name:'Show answer'}));swipe();expect(onPlayAudio).toHaveBeenCalledTimes(2);
});

test('translation prompt preserves only the current meaning translations',()=>{
 const model={...buildTrainingSenseCardModel({group:singleSenseGroup,entry:singleSenseEntry,interfaceLanguage:'en'}),entryTranslation:'путешествовать',entryTranslationAlternatives:['ездить','путешествовать']};
 render(<TrainingSenseCardStage model={model} mode="definition-to-word" interfaceLanguage="en" onAction={vi.fn()} contextPrompt={{recallTarget:'путешествовать',text:'Она ездит на поезде.',sourceText:'Zij reist met de trein.',contentNodeId:'selected',sourceTextFingerprint:'fingerprint'}}/>);
 expect(screen.getByTestId('training-face-recall-target')).toHaveTextContent('путешествовать · ездить');
 fireEvent.click(screen.getByRole('button',{name:'Show answer'}));
 expect(screen.queryByTestId('training-question-reminder')).toBeNull();
});

test("joins an elided French article on the training face and answer", () => {
  const model = {...buildTrainingSenseCardModel({group:singleSenseGroup,entry:singleSenseEntry,interfaceLanguage:"en"}),
    article:"l’",headword:"œuf",plainHeadword:"œuf"};
  render(<TrainingSenseCardStage model={model} mode="word-to-definition" contentLanguage="fr" interfaceLanguage="en" onAction={vi.fn()} />);
  expect(screen.getByRole("heading",{name:"œuf"}).parentElement).toHaveClass("gap-0");
  fireEvent.click(screen.getByRole("button",{name:"Show answer"}));
  expect(screen.getByRole("heading",{name:"œuf"}).parentElement).toHaveClass("gap-0");
});

test.each([undefined, {src:"/card-scenes/sample.webp",provider:"owned",status:"accept"}] as const)(
  "recognition gives context and conceals the definition with scene %j", (illustration) => {
  const model = buildTrainingSenseCardModel({
    group: singleSenseGroup,
    entry: {...singleSenseEntry, illustration},
    interfaceLanguage:"en",
  });
  const onAction = vi.fn();
  const onHintOpened = vi.fn();
  const props = { model, onAction, onHintOpened, interfaceLanguage:"en" as const, onPlayAudio:vi.fn() };
  const {container, rerender} = render(<TrainingSenseCardStage {...props} mode="word-to-definition"/>);
  const scene = () => container.querySelector('[src="/card-scenes/sample.webp"]');
  expect(Boolean(scene())).toBe(Boolean(illustration));
  expect(screen.getByText(model.definitions[0].text).closest('[aria-hidden=true]')).not.toBeNull();
  expect(screen.queryByRole("button", {name:"Show hint"})).toBeNull();
  expect(onHintOpened).not.toHaveBeenCalled();
  expect(screen.getByText(model.examples[0].text)).toBeVisible();
  for (let i=0; i<3; i++) {
    rerender(<TrainingSenseCardStage {...props} mode="definition-to-word"/>);
    expect(Boolean(scene())).toBe(Boolean(illustration));
    expect(screen.queryByRole("button", {name:"Show hint"})).toBeNull();
    expect(screen.queryByText(model.examples[0].text)).toBeNull();
    expect(screen.queryByText(model.headword)).toBeNull();
    rerender(<TrainingSenseCardStage {...props} mode="word-to-definition"/>);
    expect(screen.getByText(model.examples[0].text)).toBeVisible();
    expect(Boolean(scene())).toBe(Boolean(illustration));
  }
  fireEvent.click(screen.getByRole("button", {name:"Show answer"}));
  expect(Boolean(scene())).toBe(Boolean(illustration));
  expect(screen.getByText(model.definitions[0].text).closest('[aria-hidden=true]')).toBeNull();
  expect(screen.queryByTestId("training-question-reminder")).toBeNull();
  expect(onAction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name:"Good"}));
  expect(onAction).toHaveBeenCalledOnce();
});

test("a context scene follows a visible definition without exposing a hidden answer", () => {
  const illustration = {src:"/card-scenes/sample.webp",provider:"owned",status:"context"} as const;
  const model = buildTrainingSenseCardModel({
    group:singleSenseGroup,entry:{...singleSenseEntry,illustration},interfaceLanguage:"en",
  });
  const prompt = model.definitions[0];
  model.definitions = [{...prompt, definitionRecallText:"A safe cue …"}];
  const props = {model,interfaceLanguage:"en" as const,onAction:vi.fn()};
  const {container, rerender} = render(<TrainingSenseCardStage {...props} mode="word-to-definition"/>);
  const image = () => container.querySelector("img");
  expect(image()).toBeNull();
  expect(screen.getByText(prompt.text).closest('[aria-hidden=true]')).not.toBeNull();
  rerender(<TrainingSenseCardStage {...props} mode="definition-to-word"/>);
  expect(screen.getByTestId("reverse-prompt")).toContainElement(image());
  expect(screen.getByText("A safe cue …")).toBeVisible();
  expect(screen.queryByText(prompt.text)).toBeNull();
  expect(screen.queryByText(model.headword)).toBeNull();
  rerender(<TrainingSenseCardStage {...props} mode="word-to-definition"/>);
  expect(image()).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Show answer"}));
  expect(image()).toHaveAttribute("src",illustration.src);
  expect(screen.getByText(prompt.text).closest('[aria-hidden=true]')).toBeNull();
});

test("a translated cue replaces the definition, preserves the answer and survives an unavailable image", () => {
  const model = buildTrainingSenseCardModel({
    group: singleSenseGroup,
    entry: {...singleSenseEntry, illustration:{src:"/card-scenes/sample.webp",provider:"owned",status:"context"}},
    interfaceLanguage:"en",
  });
  const onAction = vi.fn();
  model.definitions[0].translation = "Translated definition";
  model.entryTranslation = "Short meaning";
  model.examples[0].translation = "Translated example";
  const {container} = render(<TrainingSenseCardStage model={model} mode="definition-to-word"
    contentLanguage="nl" translationLanguage="en" interfaceLanguage="en" onAction={onAction}/>);
  fireEvent.click(screen.getByRole("button", {name:/· en$/}));
  expect(screen.getByText(model.definitions[0].text).closest('[aria-hidden="true"]')).not.toBeNull();
  expect(screen.queryByText("Short meaning")).toBeNull();
  fireEvent.error(container.querySelector("img")!);
  expect(container.querySelector("img")).toBeNull();
  expect(screen.getByText("Translated definition")).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"Show answer"}));
  expect(screen.getByText("Short meaning")).toBeVisible();
  expect(screen.getByText("Translated definition")).toBeVisible();
  expect(screen.getByText("Translated example")).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"Translate"}));
  expect(screen.getByText("Short meaning").closest('[aria-hidden="true"]')).not.toBeNull();
  expect(screen.getByText("Translated example").closest('[aria-hidden="true"]')).not.toBeNull();
  expect(screen.getByText("Translated definition")).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"Translate"}));
  expect(screen.getByText("Short meaning")).toBeVisible();
  expect(screen.getByText("Translated example")).toBeVisible();
  expect(onAction).not.toHaveBeenCalled();
});

test("illustrated recall requests missing translations only on the answer and respects hiding while loading", () => {
  const model = buildTrainingSenseCardModel({
    group: singleSenseGroup,
    entry: {...singleSenseEntry, illustration:{src:"/card-scenes/sample.webp",provider:"owned",status:"accept"}},
    interfaceLanguage:"en",
  });
  const request = {
    actionId: "request-translation" as const,
    elementId: "sense-card.translation.request",
    messageKey: "senseCard.translation.request",
    target: {kind:"entry" as const, entryId:model.entryId, contentRevision:"revision-1"},
    targetLanguageCode: "en",
  };
  const pending = {
    ...model, entryTranslation:undefined, requestTranslationCapability:request,
    examples:model.examples.map(node => ({...node,translation:undefined})),
  };
  const onAction = vi.fn();
  const props = {mode:"definition-to-word" as const, interfaceLanguage:"en" as const, onAction};
  const {rerender} = render(<TrainingSenseCardStage {...props} model={pending}/>);
  expect(screen.queryByRole("button", {name:"Translate"})).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"Show answer"}));
  expect(onAction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name:"Translate"}));
  expect(onAction).toHaveBeenCalledWith(request);
  const retry = vi.fn();
  rerender(<TrainingSenseCardStage {...props} model={pending} translationState="failed" onRetryTranslation={retry}/>);
  fireEvent.click(screen.getAllByRole("alert")[0].querySelector("button")!);
  expect(retry).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", {name:"Translate"}));
  rerender(<TrainingSenseCardStage {...props} model={{...model,entryTranslation:"Ready meaning"}}/>);
  expect(screen.getByText("Ready meaning").closest('[aria-hidden="true"]')).not.toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"Translate"}));
  expect(screen.getByText("Ready meaning")).toBeVisible();
  expect(onAction).toHaveBeenCalledOnce();
});


test("definition touch changes language without rating and ignores vertical or cancelled gestures", () => {
 const model=buildTrainingSenseCardModel({group:singleSenseGroup,entry:singleSenseEntry,interfaceLanguage:"en"});
 model.definitions[0].translation="Translated definition";
 const onAction=vi.fn();
 render(<TrainingSenseCardStage model={model} mode="definition-to-word" contentLanguage="nl" translationLanguage="en" interfaceLanguage="en" onAction={onAction}/>);
 const area=screen.getByTestId("bilingual-definition");
 const touch=(type:"touchStart"|"touchMove"|"touchEnd"|"touchCancel",x:number,y:number)=>fireEvent[type](area,{touches:type==="touchEnd"||type==="touchCancel"?[]:[{clientX:x,clientY:y}],changedTouches:[{clientX:x,clientY:y}]});
 touch("touchStart",150,100);touch("touchMove",70,102);touch("touchEnd",70,102);
 expect(screen.getByRole("button",{name:/· en$/})).toHaveAttribute("aria-pressed","true");
 expect(screen.getByText(model.definitions[0].text).closest('[aria-hidden="true"]')).not.toBeNull();
 touch("touchStart",100,100);touch("touchMove",102,170);touch("touchEnd",102,170);
 expect(screen.getByRole("button",{name:/· en$/})).toHaveAttribute("aria-pressed","true");
 touch("touchStart",60,100);touch("touchMove",140,100);touch("touchCancel",140,100);
 expect(screen.getByRole("button",{name:/· en$/})).toHaveAttribute("aria-pressed","true");
 expect(onAction).not.toHaveBeenCalled();
});

test.each([false,true])("reverse recall omits the answer only until reveal (bilingual %s)", bilingual => {
  const model=buildTrainingSenseCardModel({group:singleSenseGroup,entry:singleSenseEntry,interfaceLanguage:"en"});
  const prompt = model.definitions[0];
  const text = "Een zin met het antwoord.";
  const cue = "Een zin met het …";
  model.definitions = [{...prompt, text, definitionRecallText:cue, translation:bilingual ? "A sentence with the answer." : undefined}];
  render(<TrainingSenseCardStage model={model} mode="definition-to-word" interfaceLanguage="en"
    contentLanguage="nl" translationLanguage="en" onAction={vi.fn()}/>);
  const face = screen.getByTestId("reverse-prompt");
  expect(face).toHaveTextContent(cue);
  expect(face).not.toHaveTextContent(text);
  fireEvent.click(screen.getByRole("button",{name:"Show answer"}));
  expect(screen.getByTestId("training-answer-scroll")).toHaveTextContent(text);
  expect(screen.getByTestId("training-answer-scroll")).not.toHaveTextContent(cue);
  expect(model.definitions[0].text).toBe(text);
});
