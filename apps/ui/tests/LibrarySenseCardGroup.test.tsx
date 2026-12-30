import React from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { LibrarySenseCardGroup } from "@/components/training/library-v2/LibrarySenseCardGroup";
import { buildLibrarySenseCardGroupModel } from "@/components/training/library-v2/librarySenseCardModel";
import { multiSenseBankGroup } from "./platformV2LibraryFixture";
import { goedGroup, nodigGroup } from "./platformV2IdiomHierarchyFixture";
import {
  gateLongHeadwordGroup,
  gateSingleSenseGroup,
} from "@/lib/platform/fixtures/senseCardV1GateFixture";

describe("LibrarySenseCardGroup", () => {
  test("loads a contextual scene only for its expanded meaning with a definition", () => {
    const src = "/card-scenes/431a83ea44100d2c.webp";
    const group = structuredClone(multiSenseBankGroup);
    const entry = group.entries.find(item => item.kind === "sense-card" && item.entryId === "entry-bank-finance");
    if (entry?.kind !== "sense-card") throw new Error("Missing bank fixture");
    entry.illustration = { src, provider: "owned", status: "context" };
    const article = () => (
      <LibrarySenseCardGroup model={buildLibrarySenseCardGroupModel(group, "en")}
        interfaceLanguage="en" onAction={vi.fn()} />
    );
    const view = render(article());
    const scene = () => view.container.querySelector<HTMLElement>(`img[src="${src}"]`);
    expect(scene()).toBeNull();
    const card = screen.getByTestId("library-sense-card-entry-bank-finance");
    fireEvent.click(within(card).getByRole("button", { name: "Expand meaning" }));
    expect(card).toContainElement(scene());
    // A stale illustration alone must never suffice, even after projection.
    const model = buildLibrarySenseCardGroupModel(group, "en");
    const meaning = model.meanings.find(item => item.entryId === entry.entryId)!;
    meaning.definition = { ...meaning.definition!, text: "   ", translation: "A translation alone" };
    view.rerender(<LibrarySenseCardGroup model={model} interfaceLanguage="en" onAction={vi.fn()} />);
    expect(scene()).toBeNull();
    view.rerender(article());
    expect(card).toContainElement(scene());
    entry.contentNodes = entry.contentNodes.filter(node => node.kind !== "definition");
    view.rerender(article());
    expect(scene()).toBeNull();
  });

  test("shows the authorized dictionary name in the article header", () => {
    const model = buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en");
    expect(model.dictionaryName).toBe(multiSenseBankGroup.dictionary.displayName);
    render(<LibrarySenseCardGroup model={model} interfaceLanguage="en" onAction={vi.fn()} />);
    const header = screen.getByTestId("sense-card-headword-lockup");
    expect(within(header).getAllByText(multiSenseBankGroup.dictionary.displayName)).toHaveLength(1);
  });

  test("keeps one source label above article metadata and avoids repeating the desktop dictionary filter", () => {
    const model=buildLibrarySenseCardGroupModel(multiSenseBankGroup,"en");
    const view=render(<LibrarySenseCardGroup model={model} dictionaryIdInSummary={model.dictionaryId} interfaceLanguage="en" onAction={vi.fn()}/>);
    const header=screen.getByTestId("sense-card-headword-lockup");
    const source=within(header).getByText(multiSenseBankGroup.dictionary.displayName);
    expect(source.parentElement?.className).toMatch(/sourceInSummary/);
    expect(header.firstElementChild).toBe(source.parentElement);
    view.rerender(<LibrarySenseCardGroup model={model} dictionaryIdInSummary="another-dictionary" interfaceLanguage="en" onAction={vi.fn()}/>);
    expect(within(header).getAllByText(multiSenseBankGroup.dictionary.displayName)).toHaveLength(1);
    expect(within(header).getByText(multiSenseBankGroup.dictionary.displayName).parentElement?.className).not.toMatch(/sourceInSummary/);
  });

  test("legacy statuses use shared typography without repetition counters", () => {
    const model = buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en");
    model.meanings = model.meanings.slice(0, 1);
    model.meanings[0].meaningProgress = undefined;
    model.meanings[0].undoKnown = null;
    model.meanings[0].schedulerPhase = "learning";
    model.meanings[0].repeatCount = 3;
    const view = render(<LibrarySenseCardGroup model={model} interfaceLanguage="en" onAction={vi.fn()} />);
    expect(screen.queryByLabelText("3×")).not.toBeInTheDocument();
    const learningClass = screen.getByText("Learning").className;
    view.unmount();
    model.meanings[0].schedulerPhase = "hidden";
    render(<LibrarySenseCardGroup model={model} interfaceLanguage="en" onAction={vi.fn()} />);
    expect(screen.getByText("Excluded").className).toBe(learningClass);
  });

  test("clicking a definition opens and closes its meaning without affecting child actions", () => {
    const onAction = vi.fn();
    render(<LibrarySenseCardGroup model={buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en")}
      interfaceLanguage="en" onAction={onAction} />);
    const card = screen.getByTestId("library-sense-card-entry-bank-finance");
    const definition = within(card).getByText("een instelling voor sparen, betalen en lenen");
    const toggle = within(card).getByRole("button", { name: "Expand meaning" });
    expect(card).toHaveAttribute("data-expanded", "false");
    fireEvent.click(definition);
    expect(card).toHaveAttribute("data-expanded", "true");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(within(card).getByRole("button", { name: "Learn" }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(card).toHaveAttribute("data-expanded", "true");
    fireEvent.click(card);
    expect(card).toHaveAttribute("data-expanded", "true");
    fireEvent.click(definition);
    expect(card).toHaveAttribute("data-expanded", "false");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(card).toHaveAttribute("data-expanded", "true");
  });

  test("selecting definition text does not toggle an open meaning", () => {
    render(<LibrarySenseCardGroup model={buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en")}
      interfaceLanguage="en" onAction={vi.fn()} />);
    const card = screen.getByTestId("library-sense-card-entry-bank-finance");
    const definition = within(card).getByText("een instelling voor sparen, betalen en lenen");
    fireEvent.click(definition);
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(definition);
    selection?.addRange(range);
    try {
      fireEvent.click(definition);
      expect(card).toHaveAttribute("data-expanded", "true");
    } finally {
      selection?.removeAllRanges();
    }
  });

  test("an active meaning can still be collapsed by clicking its definition", () => {
    const model = buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en");
    const activeMeaningId = "entry-bank-finance";
    const onActiveMeaningChange = vi.fn();
    render(<LibrarySenseCardGroup model={model} activeMeaningId={activeMeaningId}
      onActiveMeaningChange={onActiveMeaningChange} interfaceLanguage="en" onAction={vi.fn()} />);
    const card = screen.getByTestId(`library-sense-card-${activeMeaningId}`);
    expect(card).toHaveAttribute("data-expanded", "true");
    fireEvent.click(within(card).getByText("een instelling voor sparen, betalen en lenen"));
    expect(card).toHaveAttribute("data-expanded", "false");
    expect(onActiveMeaningChange).toHaveBeenCalledWith(activeMeaningId);
  });

  test("delays the selected meaning until the containing panel has entered", () => {
    const model = buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en");
    const selected = model.meanings[1].entryId;
    const view = render(<LibrarySenseCardGroup model={model} interfaceLanguage="en"
      activeMeaningId={selected} revealActiveMeaning={false} onAction={vi.fn()} />);
    expect(view.container.querySelectorAll('[data-expanded="true"]')).toHaveLength(0);
    view.rerender(<LibrarySenseCardGroup model={model} interfaceLanguage="en"
      activeMeaningId={selected} revealActiveMeaning onAction={vi.fn()} />);
    const expanded = view.container.querySelectorAll('[data-expanded="true"]');
    expect(expanded).toHaveLength(1);
    expect(expanded[0]).toHaveAttribute("data-entry-id", selected);
  });

  test("late-loaded meanings stay collapsed while the containing panel enters", () => {
    const model = buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en");
    const selected = model.meanings[1].entryId;
    const view = render(<LibrarySenseCardGroup model={{ ...model, meanings: [] }}
      interfaceLanguage="en" activeMeaningId={selected} revealActiveMeaning={false} onAction={vi.fn()} />);
    view.rerender(<LibrarySenseCardGroup model={model} interfaceLanguage="en"
      activeMeaningId={selected} revealActiveMeaning={false} onAction={vi.fn()} />);
    expect(view.container.querySelectorAll('[data-expanded="true"]')).toHaveLength(0);
    view.rerender(<LibrarySenseCardGroup model={model} interfaceLanguage="en"
      activeMeaningId={selected} revealActiveMeaning onAction={vi.fn()} />);
    expect(view.container.querySelectorAll('[data-expanded="true"]')).toHaveLength(1);
  });

  test("lookup arriving after entry expands only the selected meaning", () => {
    const model = buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en");
    const selected = model.meanings[1].entryId;
    const view = render(<LibrarySenseCardGroup model={{ ...model, meanings: [] }}
      interfaceLanguage="en" activeMeaningId={selected} onAction={vi.fn()} />);
    view.rerender(<LibrarySenseCardGroup model={model} interfaceLanguage="en"
      activeMeaningId={selected} onAction={vi.fn()} />);
    const expanded = view.container.querySelectorAll('[data-expanded="true"]');
    expect(expanded).toHaveLength(1);
    expect(expanded[0]).toHaveAttribute("data-entry-id", selected);
  });
  test("renders the goed expression, explanation, and example as one owned hierarchy", () => {
    const { container } = render(
      <LibrarySenseCardGroup
        model={buildLibrarySenseCardGroupModel(goedGroup, "en")}
        interfaceLanguage="en"
        onAction={vi.fn()}
      />,
    );

    const expression = container.querySelector('[data-content-node-id="idiom-goed"]');
    const explanation = container.querySelector(
      '[data-content-node-id="idiom-explanation-goed"]',
    );
    const example = container.querySelector(
      '[data-content-node-id="idiom-example-goed"]',
    );
    expect(expression).toContainElement(explanation as HTMLElement);
    expect(expression).toContainElement(example as HTMLElement);
    expect(expression?.querySelector("p")).toBeInTheDocument();
    expect(explanation?.querySelector("p")).toBeInTheDocument();
    expect(example?.querySelector("p")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Report/ })).not.toBeInTheDocument();
  });
  test("renders two nodig idiom roots with separate explanations", () => {
    const { container } = render(
      <LibrarySenseCardGroup
        model={buildLibrarySenseCardGroupModel(nodigGroup, "en")}
        interfaceLanguage="en"
        onAction={vi.fn()}
      />,
    );

    const idioms = container.querySelectorAll('[data-content-kind="idiom"]');
    expect(idioms).toHaveLength(2);
    expect(idioms[0].querySelectorAll('[data-content-kind="idiom-explanation"]')).toHaveLength(1);
    expect(idioms[1].querySelectorAll('[data-content-kind="idiom-explanation"]')).toHaveLength(1);
  });
  test("keeps a localized long headword usable in the single-sense fixture", () => {
    render(
      <LibrarySenseCardGroup
        model={buildLibrarySenseCardGroupModel(gateLongHeadwordGroup, "ru")}
        interfaceLanguage="ru"
        translationEnabled
        onAction={vi.fn()}
      />,
    );

    const headword = screen.getByRole("heading", {
      name: "arbeidsongeschiktheidsverzekering",
    });
    expect(headword).toBeInTheDocument();
    expect(headword.querySelectorAll("wbr")).toHaveLength(9);
    expect(headword.querySelectorAll(".whitespace-nowrap")).toHaveLength(10);
    const metadata = screen.getByTestId("sense-card-metadata");
    const scrollRegion = screen.getByTestId(
      "library-sense-card-scroll-region",
    );
    expect(within(metadata).getByText("существительное")).toBeInTheDocument();
    expect(
      metadata.compareDocumentPosition(headword) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(headword).toHaveAttribute("data-long-headword", "true");
    expect(scrollRegion).not.toContainElement(headword);
    // Details now inherits the same headword size/proportion as Training Answer.
    expect(headword.className).toContain("var(--practice-text-headword");
    expect(headword.className).not.toContain("cqw");
    expect(screen.queryByText("Значения")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Перевести" }),
    ).toBeInTheDocument();
  });

  test("keeps metadata, audio, and translation in one Details header row", () => {
    render(
      <LibrarySenseCardGroup
        model={buildLibrarySenseCardGroupModel(gateSingleSenseGroup, "nl")}
        interfaceLanguage="nl"
        translationEnabled
        onPlayAudio={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    const headerRow = screen.getByTestId("sense-card-header-row");
    const actions = within(headerRow).getByTestId("sense-card-header-actions");
    const audio = within(actions).getByRole("button", { name: "Afspelen" });
    const translate = within(actions).getByRole("button", { name: "Vertalen" });
    const headword = screen.getByRole("heading", { name: "bank" });

    expect(within(headerRow).getByTestId("sense-card-metadata")).toBeVisible();
    expect(translate).toHaveAttribute("aria-pressed", "false");
    expect(audio.compareDocumentPosition(translate) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(headerRow.compareDocumentPosition(headword) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: /meer|more/i })).toBeInTheDocument();
  });

  test("does not create a meaning ordinal badge for a one-sense group", () => {
    const { container } = render(
      <LibrarySenseCardGroup
        model={buildLibrarySenseCardGroupModel(gateSingleSenseGroup, "nl")}
        interfaceLanguage="nl"
        onAction={vi.fn()}
      />,
    );

    expect(
      container.querySelector("[data-testid='library-sense-card-entry-bank-furniture'] > [class*='ordinal']"),
    ).not.toBeInTheDocument();
  });

  test("expands and acts on each meaning independently", () => {
    const onAction = vi.fn();
    render(
      <LibrarySenseCardGroup
        model={buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en")}
        interfaceLanguage="en"
        translationEnabled
        onAction={onAction}
      />,
    );

    expect(screen.queryByText("Meanings")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("3×")).not.toBeInTheDocument();
    expect(
      screen
        .getByText("Bij welke bank hebt u een rekening?")
        .closest('[aria-hidden="true"]'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Expand meaning" }),
    ).toBeInTheDocument();
    const financeCard = screen.getByTestId(
      "library-sense-card-entry-bank-finance",
    );
    expect(financeCard).toHaveClass("py-2.5");
    const furnitureDetails = screen
      .getByText("Mila en Noor keken samen vanaf de bank naar een film.")
      .closest('[aria-hidden="false"]');
    expect(furnitureDetails).toHaveClass("mt-0");

    fireEvent.click(
      financeCard,
    );
    expect(
      screen.getByText("Bij welke bank hebt u een rekening?"),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Collapse meaning" }),
    ).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Learn" }));
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        actionId: "start-learning",
        target: expect.objectContaining({
          entryId: "entry-bank-finance",
        }),
      }),
    );

    expect(screen.getAllByRole("button", { name: "Translate" })).toHaveLength(
      1,
    );
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    expect(furnitureDetails).toHaveClass("mt-0");
    expect(
      screen.getByText("bank · financial institution"),
    ).toBeInTheDocument();
    expect(screen.getByText("bench · sofa")).toBeInTheDocument();
  });

  test("does not render the aggregate group count as card chrome", () => {
    const model = buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en");
    render(
      <LibrarySenseCardGroup
        model={{ ...model, senseCount: 7 }}
        interfaceLanguage="en"
        onAction={vi.fn()}
      />,
    );

    expect(screen.queryByText("7")).not.toBeInTheDocument();
  });

  test("approved article groups the same actions as primary + quiet row", () => {
    try {
      const model = buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en");
      const markKnown = model.meanings[1].markKnown;
      const onOpenCollections = vi.fn(), onTrainNext = vi.fn(), onAction = vi.fn();
      render(
        <LibrarySenseCardGroup
          model={{ ...model, meanings: [{ ...model.meanings[0], markKnown }, model.meanings[1]] }}
          interfaceLanguage="en"
          collectionCounts={{ "entry-bank-furniture": 2 }}
          onOpenCollections={onOpenCollections}
          onTrainNext={onTrainNext}
          onAction={onAction}
        />,
      );
      const card = screen.getByTestId("library-sense-card-entry-bank-furniture");
      const actions = within(card).getByTestId("library-primary-actions");
      const quietRow = within(actions).getByTestId("library-service-actions");
      const review = within(actions).getByRole("button", { name: "Rate knowledge" });
      expect(quietRow).not.toContainElement(review);
      expect(within(quietRow).getByRole("button", { name: "Collections · 2" })).toBeInTheDocument();
      fireEvent.click(review);
      expect(onAction).not.toHaveBeenCalled();
      fireEvent.click(within(actions).getByRole("button", { name: "Again" }));
      expect(onTrainNext).not.toHaveBeenCalled();
      expect(onAction).toHaveBeenCalledWith(expect.objectContaining({actionId:"review-card",reviewResult:"fail",target:expect.objectContaining({entryId:"entry-bank-furniture"})}));
      fireEvent.click(within(quietRow).getByRole("button", { name: "More card actions" }));
      fireEvent.click(screen.getByRole("menuitem", { name: /Mark as known/ }));
      expect(onAction).toHaveBeenCalledWith(markKnown);
      expect(actions.innerHTML).not.toMatch(/slate|indigo|emerald/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("keeps Library services alongside inline grading controls", () => {
    const model = buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en");
    const markKnown = model.meanings[1].markKnown;
    const onOpenCollections = vi.fn();
    render(
      <LibrarySenseCardGroup
        model={{
          ...model,
          meanings: [{ ...model.meanings[0], markKnown }, model.meanings[1]],
        }}
        interfaceLanguage="en"
        collectionCounts={{ "entry-bank-furniture": 2 }}
        onOpenCollections={onOpenCollections}
        onAction={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Rate knowledge" }));
    expect(
      screen.queryByRole("button", { name: "Again" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Hard" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Good" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Easy" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More card actions" }));
    expect(screen.getByRole("menuitem", { name: /Mark as known/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Collections · 2" }));
    expect(onOpenCollections).toHaveBeenCalledWith(
      expect.objectContaining({ entryId: "entry-bank-furniture" }),
    );
    const firstCard = screen.getByTestId(
      "library-sense-card-entry-bank-furniture",
    );
    expect(
      within(firstCard).getByTestId("library-primary-actions"),
    ).toContainElement(
      within(firstCard).getByRole("button", { name: "Collections · 2" }),
    );
    expect(
      within(firstCard).getByTestId("sense-card-top-actions"),
    ).toContainElement(
      within(firstCard).getByRole("button", { name: "Collapse meaning" }),
    );
    expect(within(firstCard).queryByRole("button", { name: /Report/ })).not.toBeInTheDocument();
  });

  test("resets local translation state when card type changes", async () => {
    const { rerender } = render(
      <LibrarySenseCardGroup
        model={buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en")}
        interfaceLanguage="en"
        translationEnabled
        onAction={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    expect(screen.getByText("bench · sofa")).toBeInTheDocument();

    rerender(
      <LibrarySenseCardGroup
        model={buildLibrarySenseCardGroupModel(
          {
            ...multiSenseBankGroup,
            entries: multiSenseBankGroup.entries.map((entry) =>
              entry.kind === "sense-card" ? { ...entry, card: null } : entry,
            ),
          },
          "en",
          "definition-to-word",
        )}
        interfaceLanguage="en"
        translationEnabled
        onAction={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByText("bench · sofa").closest('[aria-hidden="true"]'),
      ).toBeInTheDocument(),
    );
  });

  test("preserves typed hierarchy for optional content", () => {
    const group = {
      ...multiSenseBankGroup,
      entries: multiSenseBankGroup.entries.map((entry, index) =>
        entry.kind === "sense-card" && index === 0
          ? {
              ...entry,
              contentNodes: [
                ...entry.contentNodes,
                {
                  contentNodeId: "pattern-bank",
                  parentContentNodeId: null,
                  kind: "usage-pattern" as const,
                  order: 2,
                  text: "op de bank zitten",
                  sourceTextFingerprint: "pattern-bank-fingerprint",
                  translations: [],
                },
                {
                  contentNodeId: "idiom-bank",
                  parentContentNodeId: null,
                  kind: "idiom" as const,
                  order: 3,
                  text: "door de bank genomen",
                  sourceTextFingerprint: "idiom-bank-fingerprint",
                  translations: [],
                },
              ],
            }
          : entry,
      ),
    };
    const { container } = render(
      <LibrarySenseCardGroup
        model={buildLibrarySenseCardGroupModel(group, "en")}
        interfaceLanguage="en"
        onAction={vi.fn()}
      />,
    );

    expect(container.querySelector('[data-content-kind="usage-pattern"]')).toBeInTheDocument();
    expect(container.querySelector('[data-content-kind="idiom"]')).toBeInTheDocument();
    expect(
      container.querySelector('[data-content-kind="usage-pattern"]'),
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-content-kind="idiom"]'),
    ).toBeInTheDocument();
    expect(container.querySelector('[data-content-kind="usage-pattern"]')).toBeInTheDocument();
    expect(container.querySelector('[data-content-kind="example"]')).toBeInTheDocument();
    expect(container.querySelector('[data-content-kind="idiom"]')).toBeInTheDocument();
    const examples = container.querySelector('[data-section="examples"]');
    const usage = container.querySelector('[data-section="usage"]');
    expect(examples).toBeInTheDocument();
    expect(usage).toBeInTheDocument();
    expect(
      (examples as Element).compareDocumentPosition(usage as Node) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test("shows completed known state instead of new", () => {
    const model = buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en");
    const knownMeaning = {
      ...model.meanings[0],
      markKnown: null,
      undoKnown: {
        actionId: "undo-known" as const,
        elementId: "sense-card.known.undo",
        messageKey: "senseCard.known.undo",
        target: {
          kind: "sense-card" as const,
          entryId: model.meanings[0].entryId,
          cardTypeId: model.meanings[0].cardTypeId,
          stateRevision: "known-state",
          activeKnownMarkId: "known-mark",
          knownMarkRevision: "known-revision",
        },
      },
    };
    render(
      <LibrarySenseCardGroup
        model={{ ...model, meanings: [knownMeaning, model.meanings[1]] }}
        interfaceLanguage="en"
        onAction={vi.fn()}
      />,
    );

    const firstCard = screen.getByTestId(
      `library-sense-card-${knownMeaning.entryId}`,
    );
    expect(within(firstCard).getAllByText(/Marked as known/)).not.toHaveLength(
      0,
    );
    expect(within(firstCard).queryByText("New")).not.toBeInTheDocument();
  });

  test("renders the new state as a quiet unframed label", () => {
    render(
      <LibrarySenseCardGroup
        model={buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en")}
        interfaceLanguage="en"
        onAction={vi.fn()}
      />,
    );

    const financeCard = screen.getByTestId(
      "library-sense-card-entry-bank-finance",
    );
    const badge = within(financeCard).getByText("New").closest("span");
    expect(badge).not.toHaveClass("border");
    expect(badge?.querySelector("svg")).toBeInTheDocument();
  });
});


test("Library displays enrolled but ungraded state and never labels a missing state New", () => {
 const model=buildLibrarySenseCardGroupModel(multiSenseBankGroup,"en");
 model.meanings[0].schedulerPhase="learning";model.meanings[0].repeatCount=0;
 model.meanings[1].schedulerPhase=null;
 render(<LibrarySenseCardGroup model={model} interfaceLanguage="en" onAction={vi.fn()}/>);
 expect(screen.getByText("Learning")).toBeInTheDocument();
 expect(screen.getAllByText("Learning state unavailable").length).toBeGreaterThan(0);
 expect(screen.queryByText("New")).not.toBeInTheDocument();
});


test.each(["false", "true"])("Library Learning uses the same badge styling and icon as New (approved=%s)", approved => {
  try {
    const model = buildLibrarySenseCardGroupModel(multiSenseBankGroup, "en");
    model.meanings = model.meanings.slice(0,2).map((meaning,index) => ({...meaning, undoKnown: null, schedulerPhase: index ? "learning" : "not-started", repeatCount: 0}));
    render(<LibrarySenseCardGroup model={model} interfaceLanguage="en" onAction={vi.fn()} />);
    const fresh = screen.getByText("New");
    const learning = screen.getByText("Learning");
    expect(learning.className).toBe(fresh.className);
    expect(learning.querySelector("svg")).not.toBeNull();
  } finally {vi.unstubAllEnvs();}
});

test('membership markers distinguish selected and readable sibling meanings without changing actions',()=>{
 const model=buildLibrarySenseCardGroupModel(multiSenseBankGroup,'en'),action=vi.fn();
 const included=model.meanings[0].entryId, excluded=model.meanings[1].entryId;
 const props={model,interfaceLanguage:'en' as const,onAction:action};
 const context={name:'Lesson',membershipState:'ready' as const,includedEntryIds:new Set([included]),editable:true,busy:false};
 const view=render(<LibrarySenseCardGroup {...props} currentCollection={context}/>);
 expect(screen.getByTestId(`library-sense-card-${included}`)).toHaveAttribute('data-current-collection','included');
 const sibling=screen.getByTestId(`library-sense-card-${excluded}`);
 expect(sibling).toHaveAttribute('data-current-collection','excluded');
 expect(within(sibling).getByText('Not added')).toHaveAttribute('title', 'Collection “Lesson”');
 fireEvent.click(within(sibling).getByRole('button',{name:'Expand meaning'}));
 fireEvent.click(within(sibling).getByRole('button',{name:'Learn'}));
 expect(action).toHaveBeenCalledWith(model.meanings[1].startLearning);
 view.rerender(<LibrarySenseCardGroup {...props} currentCollection={{...context,membershipState:'failed'}}/>);
 expect(screen.queryByText('Not added')).not.toBeInTheDocument();
 expect(screen.getByTestId(`library-sense-card-${excluded}`)).toHaveAttribute('data-current-collection','unknown');
 expect(screen.getAllByText('Membership unavailable').length).toBe(model.meanings.length);
});
