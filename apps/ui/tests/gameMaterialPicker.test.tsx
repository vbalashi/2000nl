import { TrainingInteractionPreferencesProvider, defaultTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import React, { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { initialMaterial, MaterialPicker, type GameLibrary, type Material } from "@/app/games/picker";
import { ExercisePicker, PickerGames } from "@/app/games/exercisePicker";
import { GamesPreview } from "@/app/games/preview";
import { freshProgress, recordAnswer } from "@/app/games/progress";
import ru from "@/app/games/ru.json";
import en from "@/app/games/en.json";

const { fetchUserLists, dialog } = vi.hoisted(() => ({ fetchUserLists: vi.fn(), dialog: vi.fn() }));
vi.mock("@/lib/training/listService", () => ({ fetchUserLists }));
vi.mock("@/components/training/wordlist/WordsBulkDialog", () => ({
  WordsBulkDialog: (props: { onDone: (count: number) => void }) => {
    dialog(props);
    return <button type="button" onClick={() => props.onDone(1)}>Confirm in Library</button>;
  },
}));

const library: GameLibrary = {
  words: [
    { id: "sofa", article: "de", word: "bank", translation: "Zitmeubel", entryIds: ["bench"], collectionEntries: { home: ["bench"] } },
    { id: "finance", article: "de", word: "bank", translation: "Geld", entryIds: ["money"], collectionEntries: {} },
    { id: "house", article: "het", word: "huis", translation: "Woning", entryIds: ["home", "building"], collectionEntries: { home: ["home"] } },
  ],
  collections: [{ id: "home", name: "Дом" }, { id: "other", name: "Другое" }],
};
const words: Material = { ...initialMaterial, source: "words" };

function Harness({ initial = initialMaterial, data = library, changed }: {
  initial?: Material;
  data?: GameLibrary;
  changed?: () => void;
}) {
  const [material, set] = useState(initial);
  const [choosing, choose] = useState(!!initial.words.length || !!initial.collections.length);
  const common = { text: ru, language: "ru" as const, library: data, loading: false, material };
  if (!choosing) return <MaterialPicker {...common} onChange={set} onNext={() => choose(true)} />;
  return <ExercisePicker {...common} userId="local" onBack={() => choose(false)}
    onLibraryChanged={changed} onStart={vi.fn()}
    options={[{ id: "articles", count: 2 }]} selected={[]} onChange={vi.fn()} roundSize={2} total={2} />;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

test("collection opens its exercise menu directly and allows changing the collection", () => {
  render(<Harness/>);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(button("Дом"));
  expect(screen.getByText("Дом")).toBeVisible();
  expect(screen.getByText("Артикли de и het")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Добавить в коллекцию" })).toBeNull();
  fireEvent.click(button("Назад"));
  fireEvent.click(button("Другое"));
  expect(screen.getByText("Другое")).toBeVisible();
  expect(screen.queryByText("Дом")).toBeNull();
});

test("choosing words keeps the list and footer in place, without duplicating selected items", () => {
  render(<Harness initial={words}/>);
  const next = button("Выбрать упражнения");
  const seat = button(/de bank.*Zitmeubel/);
  const finance = button(/de bank.*Geld/);
  expect(next).toBeDisabled();
  fireEvent.click(seat);
  expect(seat).toHaveAttribute("aria-pressed", "true");
  expect(finance).toHaveAttribute("aria-pressed", "false");
  expect(button("Выбрать упражнения")).toBe(next);
  expect(next).toBeEnabled();
  expect(screen.getByText("Слов выбрано · 1")).toBeVisible();
  expect(screen.queryByText("Добавить в коллекцию")).toBeNull();
  expect(screen.queryByText("Артикли de и het")).toBeNull();
  expect(screen.getAllByRole("button", { name: /bank/ })).toHaveLength(2);
  fireEvent.click(finance);
  fireEvent.click(next);
  expect(screen.getByText("Zitmeubel")).toBeVisible();
  expect(screen.getByText("Geld")).toBeVisible();
  fireEvent.click(button("Назад"));
  expect(button(/de bank.*Zitmeubel/)).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(button("Очистить"));
  expect(button("Выбрать упражнения")).toBeDisabled();
});

test("a Library launch goes straight to the right meaning and search preserves selection", () => {
  render(<Harness initial={{ ...words, words: ["sofa"] }}/>);
  expect(screen.getByText("Zitmeubel")).toBeVisible();
  expect(screen.queryByText("Geld")).toBeNull();
  expect(screen.queryByRole("searchbox")).toBeNull();
  fireEvent.click(button("Назад"));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "WONING" } });
  expect(screen.queryByText("Zitmeubel")).toBeNull();
  fireEvent.click(button(/het huis.*Woning/));
  expect(screen.getByText("Слов выбрано · 2")).toBeTruthy();
  fireEvent.click(button("Выбрать упражнения"));
  expect(screen.getByText("de bank, het huis")).toBeVisible();
});

test("word list rendering is bounded and search also covers later pages", () => {
  const many = Array.from({ length: 85 }, (_, i) => ({ ...library.words[0], id: String(i), word: "test" + i }));
  render(<Harness initial={words} data={{ words: many, collections: [] }}/>);
  expect(screen.getAllByRole("button").length).toBeLessThan(40);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "test84" } });
  expect(button(/test84/)).toBeTruthy();
});

test("an exact headword stays on the first page even when many definitions mention it", () => {
  const others = Array.from({ length: 60 }, (_, i) => ({
    ...library.words[0], id: String(i), word: "test" + i, translation: "in huis",
  }));
  render(<Harness initial={words} data={{ words: [...others, library.words[2]], collections: [] }}/>);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "HUIS" } });
  expect(button(/Woning/)).toBeTruthy();
});

test("only applicable exercise types are selectable, with one or several types", () => {
  function Kinds() {
    const [selected, setSelected] = useState<string[]>([]);
    return <PickerGames text={en} language="en" total={5}
      options={[{ id: "plural", count: 2 }, { id: "articles", count: 1 }, { id: "synonyms", count: 2 }]}
      selected={selected} onChange={setSelected}/>;
  }
  render(<Kinds/>);
  expect(screen.queryByText("Verbs")).toBeNull();
  expect(screen.getByText(/Choose one or more/)).toBeVisible();
  expect(button(/Mix all exercises 5/)).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(button(/Plurals/));
  expect(button(/Mix all exercises 5/)).toHaveAttribute("aria-pressed", "false");
  expect(button(/Plurals/)).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(button(/Synonyms/));
  expect(button(/Plurals/)).toHaveAttribute("aria-pressed", "true");
  expect(button(/Synonyms/)).toHaveAttribute("aria-pressed", "true");
  expect(button(/Synonyms 2/)).toBeEnabled();
  fireEvent.click(button(/Articles/));
  expect(button(/Articles/)).toHaveAttribute("aria-pressed", "true");
  expect(button(/Plurals/)).toHaveAttribute("aria-pressed", "true");
  expect(button(/Synonyms/)).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(button(/Mix all exercises 5/));
  expect(button(/Mix all exercises 5/)).toHaveAttribute("aria-pressed", "true");
});

test("the menu explains when different exercises share a question", () => {
  render(<PickerGames text={ru} language="ru" total={3}
    options={[{ id: "verbs", count: 3 }, { id: "changes", count: 1 }]} selected={[]} onChange={vi.fn()} />);
  expect(button(/Всё вперемешку 3/)).toBeVisible();
  expect(screen.getByText("Одинаковые задания считаются один раз.")).toBeVisible();
});

test("save is opt-in and delegates the selected IDs to the standard Library confirmation", async () => {
  const changed = vi.fn();
  fetchUserLists.mockResolvedValue([]);
  render(<Harness initial={{ ...words, words: ["sofa"] }} changed={changed}/>);
  expect(fetchUserLists).not.toHaveBeenCalled();
  fireEvent.click(button("Добавить в коллекцию"));
  const confirm = await screen.findByRole("button", { name: "Confirm in Library" });
  expect(dialog).toHaveBeenLastCalledWith(expect.objectContaining({
    userId: "local", language: "ru",
    selection: expect.objectContaining({ groups: ["sofa"], all: false, language: "nl", category: "browse" }),
  }));
  expect(changed).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  expect(changed).toHaveBeenCalledOnce();
  expect(screen.getByText("Добавлено значений · 1")).toBeTruthy();
});

test("materials and exercises share one panel, with separate resumable choices for words and collections", async () => {
  const item = { id: "q", key: "key", word: "bank", skill: "article", task: "Article",
    prompt: "___ bank", answers: ["de"], explain: "de bank" };
  const pack = { id: "p", title: "Test", description: "", items: [item.id] };
  const content = {
    items: { q: item, other: { ...item, id: "other", key: "plural", skill: "plural" } },
    bindings: { q: { entryId: "bench" }, other: { entryId: "bench" } },
    packs: { articles: [pack], plural: [{ ...pack, id: "p2", items: ["other"] }] },
  };
  render(<GamesPreview userId="local" library={library} content={content} text={ru}
    progress={freshProgress()} onAnswer={vi.fn()} language="ru" />);
  const open = (label: string) => {
    fireEvent.click(button(/Изменить/));
    fireEvent.click(button(label));
    return screen.getByRole("dialog");
  };
  const close = async () => {
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Закрыть/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };
  const wordsPanel = open("Отдельные слова");
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "bank" } });
  fireEvent.click(button(/de bank.*Zitmeubel/));
  fireEvent.click(button("Выбрать упражнения"));
  expect(screen.getByRole("dialog")).toBe(wordsPanel);
  expect(wordsPanel).toHaveAccessibleName("Что потренировать?");
  fireEvent.click(within(wordsPanel).getByRole("button", { name: /Артикли/ }));
  fireEvent.click(button("Назад"));
  expect(screen.getByRole("dialog")).toBe(wordsPanel);
  expect(screen.getByRole("searchbox")).toHaveValue("bank");
  expect(button(/de bank.*Zitmeubel/)).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(button(/de bank.*Geld/));
  fireEvent.click(button("Выбрать упражнения"));
  expect(within(wordsPanel).getByRole("button", { name: /Артикли/ })).toHaveAttribute("aria-pressed", "true");
  await close();

  const collections = open("Коллекция");
  fireEvent.click(button("Дом"));
  expect(screen.getByRole("dialog")).toBe(collections);
  fireEvent.click(within(collections).getByRole("button", { name: /Множественное/ }));
  fireEvent.click(button("Назад"));
  expect(button("Дом")).toHaveAttribute("aria-current", "true");
  fireEvent.click(button("Дом"));
  expect(within(collections).getByRole("button", { name: /Множественное/ })).toHaveAttribute("aria-pressed", "true");
  await close();

  const resumed = open("Отдельные слова");
  expect(within(resumed).getByRole("button", { name: /Артикли/ })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(button("Назад"));
  expect(screen.getByRole("searchbox")).toHaveValue("bank");
});

test.each([[5,12,5],[10,12,10],[15,18,15],[20,24,20],[25,32,25],[25,12,12],[15,3,3]] as const)(
  "a Library round of %i with %i available questions starts with %i", (length, count, expected) => {
    const ids = Array.from({length:count}, (_, index) => "question-" + index);
    const content = {
      items: Object.fromEntries(ids.map(id => [id, {id,key:id,word:"bank",skill:"article",
        task:"Article",prompt:"___ bank",answers:["de"],explain:"de bank"}])),
      bindings: Object.fromEntries(ids.map(id => [id, {entryId:"bench"}])),
      packs:{articles:[{id:"a",title:"Articles",description:"",items:ids}]},
    };
    render(<TrainingInteractionPreferencesProvider userId="local" initial={{...defaultTrainingInteractions,defaultSessionSize:length}}>
      <GamesPreview userId="local" library={{ words: [], collections: [],
          scope: { total: 12318, articleCount: 12318, meaningCount: 20882, entryIds: ["bench"] } }}
        content={content} text={en} initialSource={{scope: true}} progress={freshProgress()} onAnswer={vi.fn()} language="en" />
    </TrainingInteractionPreferencesProvider>);
    fireEvent.click(button("Start · " + expected));
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax",String(expected));
  },
);

test.each([5, 20])("a scoped launch with %i articles but no complete pair never falls back to the full catalogue", size => {
  const content = {
    items: { pair: {id:"pair",key:"pair",word:"sofa",skill:"synonym",partner:"bank",
      task:"Synonym",prompt:"___",answers:["bank"],explain:""} },
    bindings: { pair: { entryId: "sofa", partnerEntryId: "bench" } },
    packs: {synonyms:[{id:"s",title:"Synonyms",description:"",items:["pair"]}]},
  };
  const closeLibraryGame = vi.fn();
  const request = vi.fn();
  render(<GamesPreview userId="local" library={{ words: [], collections: [],
      scope: { total: size, articleCount: size, meaningCount: size, entryIds: ["sofa"] } }}
    content={content} text={en} initialSource={{scope:true}} progress={freshProgress()}
    onAnswer={vi.fn()} onClose={closeLibraryGame} onRequestLibrary={request} language="en" />);
  expect(screen.getByText(en.empty)).toBeVisible();
  expect(button(en.start)).toBeDisabled();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(button(en.back));
  expect(closeLibraryGame).toHaveBeenCalledOnce();
});

test("a five-question round keeps the requested length even with more exercise types available", () => {
  const groups = ["articles", "verbs", "plural", "comparisons", "changes", "diminutive"] as const;
  const content = {
    items: Object.fromEntries(groups.map(id => [id, {id, key:id, word:"bank", skill:"article",
      task:"Article", prompt:"___ bank", answers:["de"], explain:"de bank"}])),
    bindings: Object.fromEntries(groups.map(id => [id, {entryId:"bench"}])),
    packs: Object.fromEntries(groups.map(id => [id, [{id, title:id, description:"", items:[id]}]])),
  };
  render(<TrainingInteractionPreferencesProvider userId="local" initial={{...defaultTrainingInteractions, defaultSessionSize:5}}>
    <GamesPreview userId="local" library={{words:[], collections:[],
        scope:{total:1, articleCount:1, meaningCount:1, entryIds:["bench"]}}}
      content={content} text={en} initialSource={{scope:true}} progress={freshProgress()} onAnswer={vi.fn()} language="en" />
  </TrainingInteractionPreferencesProvider>);
  for (const id of groups.slice(0, 5)) fireEvent.click(button(en.groups[id] + " 1"));
  expect(button("Diminutives 1")).toBeDisabled();
  expect(screen.getByText(/Choose up to 5 exercise types/)).toBeVisible();
  expect(button("Start · 5")).toBeEnabled();
  fireEvent.click(button("Verbs 1"));
  expect(button("Diminutives 1")).toBeEnabled();
  fireEvent.click(button("Diminutives 1"));
  fireEvent.click(button("Mix all exercises 6"));
  expect(button("Verbs 1")).toBeEnabled();
  fireEvent.click(button("Start · 5"));
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "5");
});

const benchQuestion = {
  id: "bench", key: "bench-article", word: "bank", skill: "article", task: "Article",
  cue: "bench", prompt: "Daar staat ___ bank.", answers: ["de"], explain: "de bank",
  retry: { cue: "seat", prompt: "Ik zit op ___ bank." },
};
const benchPack = { id: "benches", title: "Benches", description: "", items: [benchQuestion.id] };

test("a Library mix freezes the first repeat per question and reverses each phrase on correction", () => {
  const house = { ...benchQuestion, id: "house", key: "house-article", word: "huis",
    cue: "house", prompt: "Dit is ___ huis.", answers: ["het"], explain: "het huis",
    retry: { cue: "home", prompt: "Ik zie ___ huis." } };
  const content = {
    items: { bench: benchQuestion, house },
    bindings: { bench: { entryId: "bench" }, house: { entryId: "home" } },
    packs: { articles: [{ ...benchPack, items: ["bench", "house"] }] },
  };
  const answers = vi.fn();
  function Host() {
    const [progress, update] = useState(() => recordAnswer(freshProgress(), benchQuestion, "miss", false));
    return <GamesPreview userId="local" library={{ words: [], collections: [],
      scope: { total: 2, articleCount: 2, meaningCount: 2, entryIds: ["bench", "home"] } }}
      content={content} text={en} language="en" progress={progress} initialSource={{ scope: true }}
      onAnswer={(item, grade, retry) => {
        answers(item.id, grade, retry);
        update(current => recordAnswer(current, item, grade, retry));
      }} />;
  }
  render(<Host />);
  const click = (name: string) => fireEvent.click(button(name));
  const phrase = () => screen.getByTestId("game-phrase");
  click("Start · 2");
  expect(phrase()).toHaveTextContent("Dit is");
  expect(screen.getByText("house")).toBeVisible();
  click("de");
  click(en.next);
  expect(phrase()).toHaveTextContent("Ik zit op");
  expect(screen.getByText("seat")).toBeVisible();
  click("het");
  expect(phrase()).toHaveTextContent("Ik zit op de bank.");
  click(en.result);
  expect(screen.getByTestId("games-session")).toHaveTextContent("Dit is het huis.");
  expect(screen.getByTestId("games-session")).toHaveTextContent("Ik zit op de bank.");
  click(en.repeat + " · 2");
  expect(phrase()).toHaveTextContent("Ik zie");
  click("het");
  click(en.next);
  expect(phrase()).toHaveTextContent("Daar staat");
  expect(screen.getByText("bench")).toBeVisible();
  click("de");
  click(en.result);
  expect(screen.getByTestId("games-session")).toHaveTextContent("Ik zie het huis.");
  expect(screen.getByTestId("games-session")).toHaveTextContent("Daar staat de bank.");
  expect(answers.mock.calls).toEqual([
    ["house", "miss", false], ["bench", "miss", false],
    ["house", "yes", true], ["bench", "yes", true],
  ]);
});

test.each([
  ["articles", 0, undefined, "Daar staat"],
  ["articles", 1, undefined, "Ik zit op"],
  ["articles", 2, undefined, "Daar staat"],
  ["changes", 1, undefined, "Daar staat"],
  ["changes", 1, false, "Daar staat"],
  ["changes", 1, true, "Ik zit op"],
] as const)("collection %s after %i answers with compatible feedback %s", (group, count, compatible, expected) => {
  let progress = freshProgress();
  for (let i = 0; i < count; i++) progress = recordAnswer(progress, benchQuestion, "yes", false);
  const content = {
    items: { bench: { ...benchQuestion, retryFeedbackCompatible: compatible } },
    bindings: { bench: { entryId: "bench" } }, packs: { [group]: [benchPack] },
  };
  render(<GamesPreview userId="local" library={library} content={content} text={en} language="en"
    initialSource={{ collectionId: "home" }} progress={progress} onAnswer={vi.fn()} />);
  fireEvent.click(button("Start · 1"));
  expect(screen.getByTestId("game-phrase")).toHaveTextContent(expected);
});

test("a ready-made pack keeps its original wording even on the first repeat", () => {
  const progress = recordAnswer(freshProgress(), benchQuestion, "yes", false);
  render(<GamesPreview userId="local" content={{ items: { bench: benchQuestion }, packs: { articles: [benchPack] } }}
    text={en} language="en" progress={progress} onAnswer={vi.fn()} />);
  fireEvent.click(button(/Game sets/));
  fireEvent.click(button(en.again));
  expect(screen.getByTestId("game-phrase")).toHaveTextContent("Daar staat");
});

test("choosing individual words uses the alternate only if the question supplies one", () => {
  const other = { ...benchQuestion, id: "other", key: "another", prompt: "Nog ___ bank.", retry: undefined };
  const progress = recordAnswer(recordAnswer(freshProgress(), benchQuestion, "yes", false), other, "yes", false);
  const content = {
    items: { bench: benchQuestion, other },
    bindings: { bench: { entryId: "bench" }, other: { entryId: "bench" } },
    packs: { articles: [{ ...benchPack, items: ["bench", "other"] }] },
  };
  render(<GamesPreview userId="local" library={library} content={content} text={ru}
    language="ru" progress={progress} onAnswer={vi.fn()} />);
  fireEvent.click(button(/Изменить/));
  fireEvent.click(button("Отдельные слова"));
  fireEvent.click(button(/de bank.*Zitmeubel/));
  fireEvent.click(button("Выбрать упражнения"));
  fireEvent.click(button("Начать · 2"));
  expect(screen.getByTestId("game-phrase")).toHaveTextContent("Ik zit op");
  fireEvent.click(button("de"));
  fireEvent.click(button(ru.next));
  expect(screen.getByTestId("game-phrase")).toHaveTextContent("Nog");
});
