import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { CompactArticle } from "@/components/practice/article/CompactArticle";
import { RelationDefinitions, relationKey } from "@/components/practice/article/ArticleLayout";

const base = { referenceOnly: false, variants: [], relations: [] };
const long =
  "A complete sentence. " + "A longer annotation about the particular context and its limits. ".repeat(2);

describe("CompactArticle", () => {
  test("keeps an unlinked gloss separate and short notes complete without toggles", () => {
    render(
      <CompactArticle
        interfaceLanguage="en"
        onFollow={vi.fn()}
        lexical={{
          ...base,
          relations: [
            { kind: "synonym", text: "alpha", note: "A constraint.\nA definition." },
            { kind: "antonym", text: "beta", note: long + "\nA second definition." },
          ],
        }}
      />,
    );
    expect(screen.getByText("A constraint.")).toBeVisible();
    expect(screen.getByText("A definition.")).toBeVisible();
    expect(screen.getByText("A second definition.")).toBeVisible();
    const toggle = screen.getByRole("button");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  test("keeps exact targets distinct when expanding one or all comments", () => {
    const onFollow = vi.fn();
    const relations = ["a", "b"].map((targetEntryId) => ({
      kind: "antonym",
      text: "same",
      targetEntryId,
      targetHeadwordGroupId: "group",
      note: long,
    }));
    render(
      <RelationDefinitions.Provider
        value={
          new Map([
            [relationKey("a", "group"), "First sense"],
            [relationKey("b", "group"), "Second sense"],
          ])
        }
      >
        <CompactArticle interfaceLanguage="en" lexical={{ ...base, relations }} onFollow={onFollow} />
      </RelationDefinitions.Provider>,
    );
    const toggles = screen.getAllByRole("button", { expanded: false });
    expect(toggles).toHaveLength(2);
    fireEvent.click(toggles[0]);
    expect(toggles[1]).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect(screen.getAllByRole("button", { expanded: true })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(screen.getAllByRole("button", { expanded: false })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "same — Second sense" }));
    expect(onFollow).toHaveBeenCalledWith({
      text: "same",
      targetEntryId: "b",
      targetHeadwordGroupId: "group",
    });
  });

  test("keeps each auxiliary under its own condition", () => {
    const variants = ["neutral", "hebben", "zijn"].map((condition) => ({
      condition,
      label: condition + " condition",
      excludedExercises: [],
      forms: { auxiliary: [condition], replacement_infinitive: ["verb"] },
    }));
    render(<CompactArticle interfaceLanguage="en" lexical={{ ...base, variants }} />);
    fireEvent.click(screen.getByRole("button", { name: "Forms and variants" }));
    fireEvent.click(screen.getByRole("button", { name: "zijn + verb" }));
    expect(screen.getByRole("button", { name: "hebben + verb" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("zijn condition")).toBeVisible();
  });
});
