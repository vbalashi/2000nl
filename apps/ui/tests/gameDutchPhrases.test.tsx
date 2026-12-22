import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { dutchPhrases } from "@/app/games/dutchPhrases";
import type { Item } from "@/app/games/model";
import { GameSession } from "@/app/games/session";
import styles from "@/app/games/session.module.css";
import { ReviewList } from "@/app/games/review";
import en from "@/app/games/en.json";
import ru from "@/app/games/ru.json";

afterEach(cleanup);

const terms = (node: Element) => Array.from(node.querySelectorAll('strong[lang="nl"]'), el => el.textContent);
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

test("longer Dutch phrases take priority, respect case and boundaries, and keep repeated occurrences", () => {
  const text = "de kast, het kastje, de kast. DE deksel méde kast-één kast’s ‘kast’.";
  const phrases = ["de", "kastje", "het", "kast", "het kastje", "de kast", "de", ""];
  const {container} = render(<p>{dutchPhrases(text, phrases)}</p>);
  expect(container.textContent).toBe(text);
  expect(terms(container)).toEqual(["de kast", "het kastje", "de kast", "kast"]);
});

test("old catalogues and untrusted markup remain literal text, including regex punctuation", () => {
  const text = "a+b <img src=x> A.b [x]";
  const {container, rerender} = render(<p>{dutchPhrases(text)}</p>);
  expect(container.textContent).toBe(text);
  expect(terms(container)).toEqual([]);
  rerender(<p>{dutchPhrases(text, ["a+b", "<img src=x>", "A.b", "[x]"])}</p>);
  expect(container.textContent).toBe(text);
  expect(container.querySelector("img")).toBeNull();
  expect(terms(container)).toEqual(["a+b", "<img src=x>", "A.b", "[x]"]);
});

const noun: Item = {
  id: "cupboard", key: "cupboard-article", skill: "article", word: "kast", task: "Article",
  prompt: "Waar is ___ kast?", answers: ["de"], options: ["de", "het"],
  explain: "de kast → het kastje", feedback: { het: "kast · de · het kastje" },
  nlPhrases: ["de", "het", "de kast", "het kastje", "kast"],
};
const verb: Item = {
  id: "walking", key: "walking-past", skill: "past_singular", word: "wandelen", task: "Verb",
  prompt: "Ik ___ naar huis.", answers: ["wandelde"], input: true,
  explain: "wandelen → ik wandelde", feedback: { gewandeld: "Gewandeld · ik heb gewandeld · ik wandelde" },
  nlPhrases: ["wandelen", "Gewandeld", "gewandeld", "ik heb gewandeld", "ik wandelde"],
};

test.each(["en", "ru"] as const)("in %s only instructions have a background, including both article options", language => {
  const text = language === "en" ? en : ru;
  const onAnswer = vi.fn();
  render(<GameSession language={language} text={text} onAnswer={onAnswer} onClose={vi.fn()} onRetry={vi.fn()}
    round={{ title: "Test", questions: [noun, verb], retry: false, alternate: false }}
    summaryNote={<p>Summary</p>} />);
  const heading = () => screen.getByRole("heading", {level: 2});
  const visibleExplanation = () => screen.getByRole("status").querySelector('[data-state="miss"] [aria-hidden="false"]')!;
  expect(terms(heading())).toEqual(["de", "het"]);
  expect(screen.queryByText("Summary")).toBeNull();
  expect(heading().querySelector("strong")).toHaveClass(styles.dutch, styles.instructionTerm);
  expect(screen.getByRole("status").querySelector('[data-state="miss"]')).toBeNull();
  click("het");
  expect(terms(visibleExplanation())).toEqual(["kast", "de", "het kastje"]);
  expect(visibleExplanation().querySelector("strong")).toHaveClass(styles.dutch);
  expect(visibleExplanation().querySelector("strong")).not.toHaveClass(styles.instructionTerm);
  expect(onAnswer).toHaveBeenLastCalledWith(noun, "miss");
  click(text.next);
  expect(terms(heading())).toEqual(["wandelen"]);
  expect(heading()).not.toHaveTextContent("wandelde");
  fireEvent.change(screen.getByRole("textbox"), {target:{value:"gewandeld"}});
  click(text.check);
  expect(terms(visibleExplanation())).toEqual(["Gewandeld", "ik heb gewandeld", "ik wandelde"]);
  expect(onAnswer).toHaveBeenLastCalledWith(verb, "miss");
  click(text.result);
  expect(heading().nextElementSibling).toBe(screen.getByText("Summary"));
});

test("review solutions use the same authored Dutch phrases", () => {
  render(<ReviewList language="en" text={en} items={{[noun.id]:noun}} onReview={vi.fn()}
    entries={[{id:noun.id, day:"2026-03-08", at:1, status:"miss"}]} />);
  click(en.showAnswer);
  expect(terms(screen.getByRole("listitem"))).toEqual(["de", "het", "de kast", "het kastje"]);
});
