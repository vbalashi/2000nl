import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EditorialCatalog } from "@/components/library/catalog/EditorialCatalog";
import { EditorialExercise } from "@/components/library/catalog/EditorialExercise";
import { catalogCopy } from "@/components/library/catalog/copy";
import { catalogEntries } from "@/components/library/catalog/model";
import type { WordListSummary } from "@/lib/types";
import { parseEditorialExercise } from "@/lib/collections/editorialExercise";

vi.mock("@/lib/platform/platformV2LibraryClient", () => ({
  fetchPlatformV2LibraryGroupPage: vi.fn(async () => ({
    groups: [], librarySearch: { matchingEntryIds: [], totalGroups: 0 }, nextGroupCursor: null,
  })),
}));

function list(name: string, header: string, task: string, check: string): WordListSummary {
  return { id: name, name, language_code: "en", type: "curated",
    description: [header, task, check].join("\n\n") };
}
const writing = list("Report", "C2 · Exam A · Writing", "Describe the chart.", "Compare both years.");
const listening = list("Broadcast", "B1 · Exam A · Listening", "Listen to the weather.", "Did you catch the warning?");
const speaking = list("Pair work", "B1 · Exam A · Speaking", "Ask a question.", "Pause for a reply.");
const reading = list("Opinion", "C2 · Exam B · Reading", "Find the main idea.", "Look at the conclusion.");
const lists = [writing, listening, speaking, reading];
const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("editorial exercises", () => {
  it("only recognises complete tasks on eligible curated lists and preserves older formats", () => {
    const old = { ...writing, description: "C2 · Topic" };
    const knm = { ...writing, description: "KNM · 1" };
    const entries = catalogEntries([
      writing, old, knm, { ...writing, type: "user" }, { ...writing, is_starter: true },
      { ...writing, language_code: "nl" }, { ...writing, description: "C2 · Topic · Reading\n\nTask" },
    ], "en");
    expect(entries).toHaveLength(3);
    expect(entries.find(row => row.collection === writing)).toMatchObject({
      badge: "C2", topic: "Exam A", exercise: { skill: "Writing", task: "Describe the chart." },
    });
    expect(entries.filter(entry => !entry.exercise).map(row => row.collection)).toEqual([old, knm]);
  });

  it("intersects level, goal and skill across grouping changes and searches localized skills", async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    const ru = catalogCopy("ru");
    render(<EditorialCatalog lists={lists} locale="ru" language="en" onOpen={open}/>);
    expect(button(ru.goals)).toHaveAttribute("aria-pressed", "true");
    async function choose(label: string, value: string) {
      await user.click(button(label));
      await user.click(screen.getByRole("menuitemradio", { name: value }));
    }
    await choose(ru.goals + ": " + ru.allGoals, "Exam A");
    await choose(ru.skills + ": " + ru.allSkills, ru.writing);
    expect(button(/Report/)).toHaveTextContent("C2 · Письмо");
    expect(screen.queryByText("Broadcast")).toBeNull();
    await user.click(button(ru.levels));
    expect(button(ru.skills + ": " + ru.writing)).toBeVisible();
    await choose(ru.skills + ": " + ru.writing, ru.allSkills);
    await choose(ru.levels + ": " + ru.allLevels, "B1");
    expect(screen.queryByText("Report")).toBeNull();
    const search = screen.getByRole("searchbox", { name: ru.searchGoals });
    await user.type(search, "аудир");
    expect(screen.queryByText("Pair work")).toBeNull();
    expect(button(/Broadcast/)).toHaveTextContent("Exam A · Аудирование");
    await user.click(button(/Broadcast/));
    expect(open).toHaveBeenCalledWith(listening, expect.any(HTMLButtonElement));
    await user.clear(search);
    await user.type(search, "speaking");
    expect(button(/Pair work/)).toBeVisible();
    expect(screen.queryByText("Broadcast")).toBeNull();
  });

  it("opens a specific pick across filters, keeps the task in its source language and hides the check initially", async () => {
    const user = userEvent.setup();
    const props = { lists, locale: "en", language: "en", previewUserId: "demo", onOpen: vi.fn(), onPracticeExercise: vi.fn() };
    const { rerender } = render(<EditorialCatalog {...props}/>);
    await user.click(button("Skills: All skills"));
    await user.click(screen.getByRole("menuitemradio", { name: "Writing" }));
    rerender(<EditorialCatalog {...props} pickRequest={{ pickId: reading.id }}/>);
    const pane = within(screen.getByRole("region", { name: "Opinion" }));
    const task = pane.getByRole("region", { name: "Practice task" });
    expect(task).toHaveTextContent("C2 · Exam B · Reading");
    expect(within(task).getByText("Find the main idea.")).toHaveAttribute("lang", "en");
    const toggle = within(task).getByRole("button", { name: "Self-check", expanded: false });
    const check = document.getElementById(toggle.getAttribute("aria-controls")!);
    expect(check).not.toBeVisible();
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(check).toBeVisible();
    expect(check).toHaveTextContent("Look at the conclusion.");
    await user.keyboard(" ");
    expect(check).not.toBeVisible();
    expect(toggle).toHaveFocus();
    await user.click(pane.getByRole("button", { name: /Opinion/ }));
    expect(props.onPracticeExercise).toHaveBeenCalledWith(reading);
  });

  it("does not keep another exercise's answer expanded on a reused surface", async () => {
    const user = userEvent.setup();
    const show = (entry: WordListSummary) =>
      <EditorialExercise exercise={parseEditorialExercise(entry.description)!} language="en" locale="ru"/>;
    const { rerender } = render(show(writing));
    await user.click(button("Самопроверка"));
    expect(screen.getByText("Compare both years.")).toBeVisible();
    rerender(show(speaking));
    expect(screen.queryByText("Compare both years.")).toBeNull();
    expect(button("Самопроверка")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Pause for a reply.")).not.toBeVisible();
  });
});
