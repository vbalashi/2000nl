import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { GamesPreview } from "@/app/games/preview";
import { freshProgress, recordAnswer } from "@/app/games/progress";
import { TrainingInteractionPreferencesProvider, defaultTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import en from "@/app/games/en.json";
import ru from "@/app/games/ru.json";

vi.mock("@/lib/platform/platformV2Http", () => ({ authenticatedJsonHeaders: async () => ({}) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function question(id: string, word = id) {
  return {id, key: id, word, skill: "article", task: "Article", prompt: "___ " + word, answers: ["de"], explain: "de " + word};
}
const questions = [question("a"), question("a2", "a"), question("b"), question("c"), question("d"), question("e"), question("other")];
const pack = (id: string, items: string[]) => ({ id, title: id, description:"", items });
const content = {
  items: Object.fromEntries(questions.map(q => [q.id, q])),
  bindings: Object.fromEntries(questions.map(q => [q.id, {entryId:q.word}])),
  packs: { articles:[pack("a1", ["a","a2","b","c","d","e"])], plural:[pack("p",["other"])], stories:[pack("story",["b"])] },
};
const props = {userId:"u", language:"en" as const, text: en, content, progress:freshProgress(), onAnswer:vi.fn()};
const click = (name: RegExp | string) => fireEvent.click(screen.getByRole("button", {name}));

test("the default mix uses five different spellings before repeating an article", () => {
  const answer = vi.fn();
  render(<TrainingInteractionPreferencesProvider userId="u" initial={{...defaultTrainingInteractions,defaultSessionSize:5}}>
    <GamesPreview {...props} allEntries={["a","b","c","d","e"]} onAnswer={answer} />
  </TrainingInteractionPreferencesProvider>);
  expect(screen.queryByRole("button",{name:/Plurals/})).toBeNull();
  click("Start");
  for (let i=0;i<5;i++) {
    click("de");
    click(i===4 ? en.result : en.next);
  }
  expect(answer.mock.calls.map(([q])=>q.word)).toEqual(["a","b","c","d","e"]);
  click("Another round");
  expect(screen.getByTestId("game-card")).toBeVisible();
});

test.each(["en", "ru"] as const)("shows every available exercise immediately in %s", language => {
  const groups = ["articles", "verbs", "plural", "antonyms", "synonyms", "comparisons", "changes", "repair"];
  const packs = Object.fromEntries([...groups, "stories"].map(id => [id, [pack(id, ["a"])]]));
  const {container} = render(<GamesPreview {...props} language={language} text={language === "ru" ? ru : en}
    content={{...content, packs}} allEntries={["a"]} />);
  expect(screen.getByRole("heading", {level: 1})).toHaveTextContent(
    language === "ru" ? "Выберите одно или несколько упражнений" : "Choose one or more exercises"
  );
  const tiles = Array.from(container.querySelectorAll<HTMLButtonElement>("button[data-game]"));
  expect(tiles.map(tile => tile.dataset.game)).toEqual(groups);
  expect(screen.queryByRole("button", {name: /^(All exercises|Show less|Все упражнения|Свернуть)$/})).toBeNull();
  fireEvent.click(tiles[7]);
  expect(tiles[7]).toHaveAttribute("aria-pressed", "true");
  expect(container.querySelectorAll("button[data-game]")).toHaveLength(groups.length);
});

test.each(["en", "ru"] as const)("previews the actual all-new round size and time before Start in %s", language => {
  const pool = Array.from({length: 17}, (_, i) => question(String(i)));
  const catalog = {
    items: Object.fromEntries(pool.map(q => [q.id, q])),
    bindings: Object.fromEntries(pool.map(q => [q.id, {entryId:q.word}])),
    packs: {articles: [pack("a", pool.map(q => q.id))]},
  };
  const {container} = render(<TrainingInteractionPreferencesProvider userId="u" initial={{...defaultTrainingInteractions,defaultSessionSize:15}}>
    <GamesPreview {...props} language={language} text={language === "ru" ? ru : en} content={catalog} allEntries={pool.map(q => q.word)} />
  </TrainingInteractionPreferencesProvider>);
  const summary = container.querySelector("footer [role=status]")!;
  expect(summary).toHaveTextContent(language === "ru" ? "15 заданий · ~5 мин" : "15 questions · ~5 min");
  expect(summary.nextElementSibling?.tagName).toBe("BUTTON");
});

test("pressing an exercise narrows the next round and preserves the choice on return", () => {
  render(<GamesPreview {...props} allEntries={["a","other"]} />);
  click(/Plurals/);
  expect(screen.getByRole("status")).toHaveTextContent("Plurals · 1 question · <1 min");
  click("Start");
  expect(screen.getByTestId("game-phrase")).toHaveTextContent("other");
  click("Leave round");
  expect(screen.getByRole("button", {name:/Plurals/})).toHaveAttribute("aria-pressed","true");
  click(/Articles/);
  expect(screen.getByRole("status")).toHaveTextContent("3 questions · ~1 min");
  click(/Mix all exercises/);
  expect(screen.getByRole("button", {name:/Plurals/})).toHaveAttribute("aria-pressed","false");
});

test("never exposes an unfiltered round during load, on failure or for an empty Library", () => {
  const reload = vi.fn();
  const view = render(<GamesPreview {...props} onReload={reload} />);
  expect(screen.getByRole("button",{name:"Start"})).toBeDisabled();
  view.rerender(<GamesPreview {...props} onReload={reload} allEntries={null} />);
  click("Try again");
  expect(reload).toHaveBeenCalledOnce();
  view.rerender(<GamesPreview {...props} onReload={reload} allEntries={[]} />);
  expect(screen.getByRole("button",{name:"Start"})).toBeDisabled();
});

test("a topic starts directly and returns without borrowing unrelated questions", () => {
  const close=vi.fn();
  render(<GamesPreview {...props} onClose={close} returnTo="progress"
    initialSource={{topic:{name:"My topic",ids:["other"]}}} />);
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax","1");
  expect(screen.getByTestId("game-phrase")).toHaveTextContent("other");
  click("de");
  click(en.result);
  click("Back to topic");
  expect(close).toHaveBeenCalledOnce();
});

test("a topic with no matches keeps a direct route back", () => {
  const close=vi.fn();
  render(<GamesPreview {...props} onClose={close} returnTo="progress"
    initialSource={{topic:{name:"Empty",ids:["missing"]}}} />);
  expect(screen.queryByTestId("game-card")).toBeNull();
  click("Back to topic");
  expect(close).toHaveBeenCalledOnce();
});

test("eligible previous mistakes appear in the preview without inflating the new count", () => {
  const progress = recordAnswer(freshProgress(),questions[0],"miss",false,"2001-01-01");
  render(<GamesPreview {...props} progress={progress} allEntries={["a","b"]} />);
  expect(screen.getByRole("status")).toHaveTextContent("2 new · 1 to review · ~1 min");
  click("Start");
  expect(screen.getByTestId("game-phrase")).toHaveTextContent("a");
});

test.each(["first", "second"])("a learning round keeps a pair with just the %s meaning started", async anchor => {
  const pair = { ...question("pair", "groot"), skill: "antonym", partner: "klein", answers: ["klein"], options: ["klein","rood"] };
  const catalog = {
    ...content, items: {...content.items, pair},
    bindings: {...content.bindings, pair: {entryId:"first", partnerEntryId:"second"}},
    packs: {...content.packs, antonyms: [pack("ant", ["pair"])]},
  };
  const api = vi.fn(async () => Response.json({entryIds:["first","second","a"], learningIds:[anchor]}));
  vi.stubGlobal("fetch", api);
  const progress = recordAnswer(freshProgress(),questions[0],"miss",false,"2001-01-01");
  render(<GamesPreview {...props} progress={progress} content={catalog} />);
  expect(api).not.toHaveBeenCalled();
  click(/Library.*Change/);
  click(/Words and phrases/);
  await screen.findByRole("button",{name:/Library.*phrases.*Change/});
  expect(api).toHaveBeenCalledWith("/games/words?scope=learning",expect.objectContaining({cache:"no-store"}));
  expect(screen.queryByRole("button",{name:/Articles|Mistakes and hints/})).toBeNull();
  click(/Antonyms.*1 question/);
  click("Start");
  expect(screen.getByTestId("game-card")).toHaveTextContent("klein");
});

test("a failed learning request can be retried and an empty scope never silently starts All words", async () => {
  const api = vi.fn().mockResolvedValueOnce(new Response(null,{status:503}))
    .mockResolvedValueOnce(Response.json({entryIds:["a"], learningIds:[]}));
  vi.stubGlobal("fetch",api);
  render(<GamesPreview {...props} />);
  click(/Library.*Change/);
  click(/Words and phrases/);
  expect(await screen.findByRole("alert")).toHaveTextContent(en.libraryUnavailable);
  click(/Words and phrases/);
  await screen.findByText(/No exercises yet/);
  expect(screen.getByRole("button",{name:"Start"})).toBeDisabled();
  click(/Library.*Change/);
  click("All words");
  expect(screen.getByRole("button",{name:"Start"})).toBeEnabled();
});
