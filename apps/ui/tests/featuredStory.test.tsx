import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { TrainingInteractionPreferencesProvider, defaultTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import { GamesPreview } from "@/app/games/preview";
import { freshProgress, recordAnswer } from "@/app/games/progress";
import ru from "@/app/games/ru.json";
import en from "@/app/games/en.json";

afterEach(cleanup);
const featured = () => within(screen.getByRole("region", {name: "Boeken"}));

function overview(total: number, seen: number, language: "ru" | "en" = "ru", length: 5 | 10 | 15 | 20 | 25 = 15) {
  const questions = Array.from({ length: total }, (_, i) => ({
    id: String(i), key: String(i), word: "boek", skill: "article", task: "Article",
    prompt: "___ boek", answers: ["het"], explain: "het boek",
  }));
  const items = Object.fromEntries(questions.map(q => [q.id, q]));
  const story = { id: "s", title: "Boeken", description: "", items: questions.map(q => q.id) };
  // An answered question counts towards completion even when the learner used a hint.
  const progress = questions.slice(0, seen).reduce((p, q) => recordAnswer(p, q, "hint", false), freshProgress());
  function StoryHost() {
    const [current, setCurrent] = React.useState(progress);
    return <GamesPreview userId="local" content={{ items, packs: { stories: [story, { ...story, id: "s2", title: "Later" }] } }}
      language={language} text={language === "ru" ? ru : en} progress={current}
      onAnswer={(item, grade, retry) => setCurrent(p => recordAnswer(p, item, grade, retry))} />;
  }
  render(<TrainingInteractionPreferencesProvider userId="local" initial={{...defaultTrainingInteractions,defaultSessionSize:length}}>
    <StoryHost />
  </TrainingInteractionPreferencesProvider>);
  fireEvent.click(screen.getByRole("button", {name: /Истории|Stories/}));
  return screen.getByRole("progressbar");
}

test("story overview estimates only the remaining work and resumes the same story", () => {
  const bar = overview(12, 4, "ru", 5);
  expect(bar).toHaveAttribute("aria-valuenow", "4");
  expect(bar).toHaveAttribute("aria-valuemax", "12");
  expect(bar.querySelectorAll("[data-completed=true]")).toHaveLength(4);
  expect(bar.querySelectorAll("[data-completed=false]")).toHaveLength(8);
  expect(featured().getByText(/Осталось 8 заданий/)).toBeVisible();
  expect(screen.getByText(/Около 3 мин/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Продолжить" }));
  expect(screen.getByTestId("game-card")).toBeVisible();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "4");
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "12");
  for (let index = 0; index < 5; index++) {
    fireEvent.click(screen.getByRole("button", { name: "het" }));
    fireEvent.click(screen.getByRole("button", { name: index === 4 ? ru.result : ru.next }));
  }
  fireEvent.click(screen.getByRole("button", { name: ru.nextRound }));
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Boeken");
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "9");
  fireEvent.click(screen.getByRole("button", { name: "Выйти из раунда" }));
  expect(featured().getByText(/Осталось 3 задания/)).toBeVisible();
});

test.each([[15, 15], [16, 0]])("a story of %i questions keeps the exact accessible count", (total, marks) => {
  const bar = overview(total, total - 1, "en");
  expect(bar.querySelectorAll("[data-completed]")).toHaveLength(marks);
  expect(bar).toHaveAttribute("aria-valuenow", String(total - 1));
  expect(bar).toHaveAttribute("aria-valuemax", String(total));
  expect(featured().getByText(/1 question left/)).toBeVisible();
});

test("finished stories offer a replay without a stale estimate", () => {
  overview(12, 12);
  expect(featured().getByText("История пройдена")).toBeVisible();
  expect(screen.queryByText(/Около/)).toBeNull();
  expect(screen.getByRole("button", { name: "Пройти заново" })).toBeVisible();
});

test("a replay also uses the chosen length and reaches the story tail", () => {
  overview(12, 12, "en", 10);
  fireEvent.click(screen.getByRole("button", {name:en.again}));
  for (let index = 0; index < 10; index++) {
    fireEvent.click(screen.getByRole("button", {name:"het"}));
    fireEvent.click(screen.getByRole("button", {name:index === 9 ? en.result : en.next}));
  }
  fireEvent.click(screen.getByRole("button", {name:en.nextRound}));
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "10");
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "12");
});
