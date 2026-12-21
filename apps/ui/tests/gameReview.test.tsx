import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Item } from "@/app/games/model";
import { ReviewList } from "@/app/games/review";
import en from "@/app/games/en.json";
import ru from "@/app/games/ru.json";

afterEach(cleanup);

const article: Item = {
  id: "one", key: "book:article", skill: "article", word: "boek", task: "Article",
  prompt: "___ boek is hier.", answers: ["het"], explain: "het boek",
  retry: { prompt: "Ik lees ___ boek." },
};
const verb: Item = {
  id: "two", key: "read:verb", skill: "past_singular", word: "lezen", task: "Verb",
  prompt: "Gisteren ___ ik.", answers: ["las"], explain: "lezen → las",
};
const props = {
  items: { one: article, two: verb },
  entries: [
    { id: article.id, day: "2026-03-08", at: 1, status: "miss" as const },
    { id: verb.id, day: "2026-03-09", at: 2, status: "hint" as const },
  ],
};
const button = (name: string) => screen.getByRole("button", { name });

test("looking at one solution preserves the rest and never starts a round", () => {
  const review = vi.fn();
  render(<ReviewList {...props} text={ru} language="ru" onReview={review} />);
  const [first, second] = screen.getAllByRole("listitem");
  expect(first).toHaveTextContent("Ошибка");
  expect(first).toHaveTextContent("… boek is hier.");
  expect(first).not.toHaveTextContent("het boek");
  expect(second).toHaveTextContent("С подсказкой");
  fireEvent.click(within(first).getByRole("button", { name: "Показать ответ" }));
  expect(first).toHaveTextContent("Het boek is hier.");
  expect(first).toHaveTextContent("het boek");
  expect(second).not.toHaveTextContent("las");
  expect(button("Скрыть ответ")).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(button("Скрыть ответ"));
  expect(first).not.toHaveTextContent("het boek");
  expect(review).not.toHaveBeenCalled();
});

test("filtering separates misses and hints and sends only the chosen group to practice", () => {
  const review = vi.fn();
  render(<ReviewList {...props} text={en} language="en" onReview={review} />);
  fireEvent.click(button("Mistakes"));
  expect(screen.getByRole("listitem")).toHaveTextContent("Incorrect");
  fireEvent.click(button("With hints"));
  expect(screen.getByRole("listitem")).toHaveTextContent("With a hint");
  expect(screen.getByRole("listitem")).toHaveTextContent("lezen");
  fireEvent.click(button("Review · 1"));
  expect(review).toHaveBeenCalledWith([props.entries[1]]);
  fireEvent.click(button("All"));
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  expect(button("Review · 2")).toBeEnabled();
});

test("only shows applicable actions as marks clear on another device", () => {
  const view = (entries: typeof props.entries) =>
    <ReviewList {...props} entries={entries} text={en} language="en" onReview={vi.fn()} />;
  const { rerender } = render(view(props.entries));
  fireEvent.click(button("With hints"));
  rerender(view([props.entries[0]]));
  expect(screen.queryByRole("group")).toBeNull();
  expect(screen.getByRole("listitem")).toHaveTextContent("Incorrect");
  rerender(view([]));
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByText(en.hardEmpty)).toBeVisible();
});
