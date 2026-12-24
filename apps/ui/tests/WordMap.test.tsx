import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { WordGlimpse, WordMap } from "@/components/words/WordMap";
import { layout, nearest } from "@/components/words/sky";
import { isKnownMeaning } from "@/components/words/types";
import type { WordEntry, WordMapProps, WordPage } from "@/components/words/types";

vi.mock("@/lib/i18n/useInterfaceLanguage", () => ({ useInterfaceLanguage: () => "ru" }));

const goal = { key: "uA2", section: "По программе", label: "До A2", known: 1, total: 2 };
const privateGoal = { key: "personal", section: "Свои слова", label: "Мои коллекции", known: 1, total: 1 };
const topics = [
  { id: "a", title: "Test A", personal: false, known: 1, total: 2 },
  { id: "b", title: "Test B", personal: false, known: 1, total: 1 },
];
const entries: WordEntry[] = [
  { id: "one", word: "term", definition: "een", direct: 3, reverse: 2, topics: [...topics, { id: "c", title: "Test C" }] },
  { id: "two", word: "term", definition: "twee", direct: 1, reverse: 3, topics: [topics[0]] },
];
const page: WordPage = { goal, goals: [goal, privateGoal], topics, points: entries, version: "v1" };
const detail: WordPage = { ...page, topic: topics[0], entries };
const props = (): WordMapProps => ({
  page, language: "nl", onGoal: vi.fn(), onTopic: vi.fn(), onLaunch: vi.fn(), loadEntry: vi.fn(), loadHistory: vi.fn(),
});
const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("Word map", () => {
  it.each([/Цель.*До A2/, /Как считается прогресс/])("Back dismisses %s and keeps the map and goal", async name => {
    const handlers = props();
    const map = "?destination=statistics&view=words&goal=uA2";
    history.replaceState({}, "", "/?destination=statistics");
    history.pushState({}, "", "/" + map);
    render(<WordMap {...handlers} />);
    const trigger = button(name);
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    history.back();
    await waitFor(() => expect(trigger).toHaveAttribute("aria-expanded", "false"));
    expect(location.search).toBe(map);
    if (trigger.getAttribute("aria-haspopup") === "menu") expect(trigger).toHaveFocus();
    expect(handlers.onGoal).not.toHaveBeenCalled();
  });

  it("does not add a second Back step for a meaning already opened by URL", async () => {
    const topic = "?destination=statistics&view=words&goal=uA2&topic=a";
    history.pushState({}, "", "/" + topic);
    history.pushState({}, "", "/" + topic + "&entry=one");
    render(<WordMap {...props()} page={detail} onEntry={vi.fn()} selectedEntry="one" />);
    expect(await screen.findByRole("dialog")).toBeVisible();

    history.back();
    await waitFor(() => expect(location.search).toBe(topic));
  });

  it("opens the account's goal from a single summary button, with no start action", async () => {
    const onOpen = vi.fn();
    render(<WordGlimpse goal={{ ...goal, key: "uC1", label: "До C1", known: 0, total: 594 }} onOpen={onOpen} />);
    expect(screen.getByText("Цель · До C1")).toBeVisible();
    await userEvent.click(button(/Мои слова.*Цель · До C1.*Знаю 0 из 594/));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("fills each divider only for known meanings, preserving the accessible counts", () => {
    const newTopic = { ...topics[0], id: "c", title: "Test C", known: 0 };
    render(<WordMap {...props()} page={{ ...page, topics: [...topics, newTopic] }} />);
    const fill = (name: RegExp) => button(name).querySelector('[aria-hidden="true"] > i');
    expect(fill(/Test A.*Знаю 1 из 2/)).toHaveStyle({ width: "50%" });
    expect(fill(/Test B.*Знаю 1 из 1/)).toHaveStyle({ width: "100%" });
    expect(fill(/Test C.*Знаю 0 из 2/)).toBeNull();
  });

  it("groups the same goal by level and restores the expanded topic on return", async () => {
    const user = userEvent.setup();
    const handlers = props();
    const levels = [
      { key: "A1", label: "A1", known: 1, total: 2, topicIds: ["a"] },
      { key: "A2", label: "A2", known: 1, total: 1, topicIds: ["b"] },
    ];
    const overview = <WordMap {...handlers} page={{ ...page, levels }} />;
    const view = render(overview);
    await user.click(button("Уровни"));
    expect(button("Уровни")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Знаю 1 из 2");
    expect(screen.queryByRole("button", { name: /Test A/ })).toBeNull();
    await user.click(button(/^A1.*Знаю 1 из 2/));
    expect(button(/^A2.*Знаю 1 из 1/)).toHaveAttribute("aria-expanded", "false");
    await user.click(button(/Test A/));
    expect(handlers.onTopic).toHaveBeenCalledWith("a");
    view.rerender(<WordMap {...handlers} page={{ ...detail, levels }} />);
    expect(screen.queryByRole("button", { name: "Уровни" })).toBeNull();
    await user.click(button("Мои слова"));
    view.rerender(overview);
    expect(button(/Test A/)).toHaveFocus();
    expect(button(/^A1.*Знаю/)).toHaveAttribute("aria-expanded", "true");
    await user.click(button("Темы"));
    expect(button(/Test B/)).toBeVisible();
    expect(handlers.onGoal).not.toHaveBeenCalled();
    expect(handlers.onLaunch).not.toHaveBeenCalled();
  });

  it("keeps a flat list for a single level, KNM or personal collections", () => {
    const view = render(<WordMap {...props()} />);
    for (const key of ["A2", "KNM", "personal"]) {
      const levels = [{ key, label: key, known: 1, total: 2, topicIds: ["a", "b"] }];
      view.rerender(<WordMap {...props()} page={{ ...page, goal: { ...goal, key }, levels }} />);
      expect(screen.queryByRole("button", { name: "Уровни" })).toBeNull();
      expect(button(/Test A/)).toBeVisible();
    }
  });

  it("keeps the unique total, supports goal selection and returns focus to the opened topic", async () => {
    const user = userEvent.setup();
    const handlers = props();
    const { rerender } = render(<WordMap {...handlers} />);
    expect(screen.getByRole("status")).toHaveTextContent("Знаю 1 из 2");
    expect(screen.getByRole("status")).toHaveTextContent("Изучаю 1");
    expect(screen.queryByText(/Осталось|Выберите тему|Знаю в обе стороны|Мои слова/)).toBeNull();
    expect(button(/Test A/)).toHaveTextContent("1 из 2");
    expect(button(/Test B/)).toHaveTextContent("1 из 1");
    await user.click(button(/Цель.*До A2/));
    await user.click(screen.getByRole("menuitemradio", { name: /Мои коллекции/ }));
    expect(handlers.onGoal).toHaveBeenCalledWith("personal");
    await user.click(button(/Test A/));
    expect(handlers.onTopic).toHaveBeenCalledWith("a");
    rerender(<WordMap {...handlers} page={detail} />);
    expect(screen.getByRole("heading", { name: "Test A" })).toHaveFocus();
    await user.click(button("Мои слова"));
    expect(handlers.onTopic).toHaveBeenCalledWith(null);
    rerender(<WordMap {...handlers} />);
    expect(button(/Test A/)).toHaveFocus();
    expect(handlers.onLaunch).not.toHaveBeenCalled();
  });

  it("opens a meaning by keyboard, explains both directions and lists all its collections", async () => {
    const user = userEvent.setup();
    const handlers = props();
    render(<WordMap {...handlers} page={detail} />);
    const word = button(/term een Знаю/);
    expect(button(/term twee Изучаю/)).toBeVisible();
    word.focus();
    await user.keyboard("{Enter}");
    const dialog = within(screen.getByRole("dialog", { name: "term" }));
    expect(dialog.getByRole("heading", { name: "term" })).toHaveAttribute("lang", "nl");
    expect(dialog.getByRole("img", { name: "Знаю в обе стороны" })).toHaveAttribute("width", "20");
    expect(dialog.getByText("Отмечено знакомым")).toBeVisible();
    expect(dialog.getByText("Закреплено")).toBeVisible();
    expect(dialog.getByText("В подборках")).toBeVisible();
    expect(dialog.getAllByRole("listitem").map(el => el.textContent)).toEqual(["Test A", "Test B", "Test C"]);
    expect(dialog.queryByText("В общем итоге это одно значение.")).toBeNull();
    expect(handlers.loadEntry).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "Закрыть" }));
    expect(word).toHaveFocus();
  });

  it("uses the word as the title and separates topics from personal collections", () => {
    const entry: WordEntry = { ...entries[0], word: "voorbeeld", topics: [topics[0]], collections: ["Mine"] };
    const view = (value: WordEntry) => <WordMap {...props()} page={{ ...detail, entries: [value] }} selectedEntry={value.id} onEntry={vi.fn()} />;
    const ui = render(view(entry));
    const dialog = within(screen.getByRole("dialog", { name: "voorbeeld" }));
    expect(dialog.getByText("В подборке").parentElement).toHaveTextContent("Test A");
    expect(dialog.getByText("Коллекция").parentElement).toHaveTextContent("Mine");
    expect(dialog.queryByText("В общем итоге это одно значение.")).toBeNull();
    ui.rerender(view({ ...entry, topics: [], direct: 0, reverse: 0 }));
    expect(dialog.queryByText("В подборке")).toBeNull();
    expect(dialog.queryByText("Новое значение")).toBeNull();
    expect(dialog.queryByText("В общем итоге это одно значение.")).toBeNull();
    expect(dialog.getByRole("img", { name: "Не начато" })).toBeVisible();
    ui.rerender(view({ ...entry, direct: 1, reverse: 0 }));
    expect(dialog.getByRole("img", { name: "Изучаю" })).toBeVisible();
    ui.rerender(view({ ...entry, direct: 1, reverse: 3 }));
    expect(dialog.getByRole("img", { name: "Знаю в одном направлении" })).toBeVisible();
  });

  it("offers only the selected topic action and no launch when a plan is empty", async () => {
    const handlers = props();
    const { rerender } = render(<WordMap {...handlers} page={detail} />);
    expect(screen.queryByText(/На паузе/)).toBeNull();
    await userEvent.click(button("Тренироваться по теме"));
    expect(handlers.onLaunch).toHaveBeenCalledOnce();
    rerender(<WordMap {...handlers} page={detail} disabled />);
    expect(button("Тренироваться по теме")).toBeDisabled();
    rerender(<WordMap {...handlers} page={detail} notice="Пока нет карточек" />);
    expect(screen.queryByRole("button", { name: "Тренироваться по теме" })).toBeNull();
    await userEvent.click(button("К другим темам"));
    expect(handlers.onTopic).toHaveBeenCalledWith(null);
    expect(handlers.onLaunch).toHaveBeenCalledOnce();
  });

  it("rejects stale details and lets the user retry a failed star lookup or close it with Escape", async () => {
    const handlers = props();
    const onEntry = vi.fn();
    const loadEntry = vi.fn().mockResolvedValueOnce(entries[1]).mockResolvedValueOnce(entries[0]);
    render(<WordMap {...handlers} onEntry={onEntry} selectedEntry="one" loadEntry={loadEntry} />);
    expect(await screen.findByText("Не удалось открыть значение.")).toBeVisible();
    expect(screen.queryByText("twee")).toBeNull();
    await userEvent.click(button("Повторить"));
    expect(await screen.findByText("een")).toBeVisible();
    fireEvent(screen.getByRole("dialog"), new Event("cancel"));
    expect(onEntry).toHaveBeenCalledWith(null);
  });

  it("gives personal collections their own action and distinguishes a first encounter from mastery", () => {
    const topic = { ...topics[0], known: 0, personal: true };
    const custom = { ...goal, key: "personal", known: 0 };
    render(<WordMap {...props()} page={{ ...detail, goal: custom, topic }} />);
    expect(button("Тренироваться по коллекции")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Знаю 0 из 2");
    expect(isKnownMeaning(entries[0])).toBe(true);
    expect(isKnownMeaning(entries[1])).toBe(false);
  });

  it("focuses the first newly shown meaning after a keyboard request for more", async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ ...entries[0], id: String(i), word: "term " + i }));
    render(<WordMap {...props()} page={{ ...detail, points: many, entries: many }} />);
    const user = userEvent.setup();
    button("Показать ещё").focus();
    await user.keyboard("{Enter}");
    expect(button(/term 40 /)).toHaveFocus();
  });

  it("shows started meanings even when no meaning is yet known in both directions", () => {
    const start = { ...goal, known: 0 };
    render(<WordMap {...props()} page={{ ...page, goal: start, points: [entries[1]] }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Знаю 0 из 2");
    expect(screen.getByRole("status")).toHaveTextContent("Изучаю 1");
  });

  it("positions every real meaning once and preserves hit targets as answers and order change", () => {
    const points = Array.from({ length: 950 }, (_, i) => ({ ...entries[i % 2], id: String(i) }));
    const stars = layout(points, 280, 94);
    const changed = layout(points.reverse().map(p => ({ ...p, direct: 0 })), 280, 94);
    const coords = (stars: ReturnType<typeof layout>) => stars.map(({ x, y, id }) => [x, y, id]);
    expect(coords(stars)).toEqual(coords(changed));
    expect(stars.every(({ x, y }) => x > 0 && x < 280 && y > 0 && y < 94)).toBe(true);
    expect(stars.every(({ x, y, id }) => nearest(stars, x, y)?.id === id)).toBe(true);
    expect(nearest(stars, -20, -20)).toBeUndefined();
  });
});

it("offers the library when the only personal collection is exhausted", async () => {
  const personal = { ...topics[1], personal:true };
  const onFindWords = vi.fn();
  render(<WordMap {...props()} page={{...detail, goal:privateGoal, topic:personal, topics:[personal]}}
    notice="Нет карточек" onFindWords={onFindWords} />);
  await userEvent.click(button("Найти слова в Библиотеке"));
  expect(onFindWords).toHaveBeenCalledOnce();
});

it("cancels the protected request when the star dialog closes", () => {
  const handlers = props();
  const loadEntry = vi.fn((_id:string, _signal?:AbortSignal) => new Promise<WordEntry>(() => {}));
  const view = render(<WordMap {...handlers} onEntry={vi.fn()} selectedEntry="one" loadEntry={loadEntry} />);
  const signal = loadEntry.mock.calls[0][1]!;
  expect(signal.aborted).toBe(false);
  view.rerender(<WordMap {...handlers} onEntry={vi.fn()} loadEntry={loadEntry} />);
  expect(signal.aborted).toBe(true);
});

it("keeps a topic's text and progress when the optional illustration request fails", async () => {
  const entry = { ...entries[0], hasIllustration: true };
  const loadEntry = vi.fn().mockRejectedValue(new Error("offline"));
  render(<WordMap {...props()} page={{ ...detail, entries: [entry] }} selectedEntry={entry.id}
    onEntry={vi.fn()} loadEntry={loadEntry} />);
  const dialog = screen.getByRole("dialog", { name: entry.word });
  expect(within(dialog).getByText(entry.definition)).toBeVisible();
  expect(loadEntry).toHaveBeenCalledOnce();
  await loadEntry.mock.results[0].value.catch(() => {});
  expect(within(dialog).queryByText("Не удалось открыть значение.")).toBeNull();
  expect(within(dialog).getByText("Закреплено")).toBeVisible();
});

it("shows the illustration's source, license and modifications while the image is available", async () => {
  const illustration = "/api/training/word-progress/art?entry=one";
  const sourceUrl = "https://example.com/word-atlas/one";
  const loadEntry = vi.fn().mockResolvedValue({
    ...entries[0], illustration, illustrationCredit: { sourceUrl },
  });
  render(<WordMap {...props()} page={page} selectedEntry={entries[0].id} onEntry={vi.fn()} loadEntry={loadEntry} />);
  const dialog = within(await screen.findByRole("dialog", { name: entries[0].word }));
  expect(dialog.getByRole("link", { name: "Word Atlas contributors（词光）" })).toHaveAttribute("href", sourceUrl);
  expect(dialog.getByRole("link", { name: "CC BY 4.0" })).toHaveAttribute("href", "https://creativecommons.org/licenses/by/4.0/");
  expect(dialog.getByText("Размер изменён, изображение перекодировано", { exact: false })).toBeVisible();

  fireEvent.error(screen.getByAltText(""));
  expect(dialog.queryByRole("link", { name: "CC BY 4.0" })).toBeNull();
  expect(dialog.getByText(entries[0].definition)).toBeVisible();
});

it("uses the supplied contour, sharing corners and keeping only real meanings clickable", () => {
  const contour = [[8, 40, 50, 90, 92, 40, 8, 40], [50, 90, 50, 10]];
  const points = Array.from({ length: 32 }, (_, i) => ({ ...entries[0], id: String(i) }));
  for (const n of [1, 2, 4, 18, 32]) {
    const group = points.slice(0, n);
    const stars = layout(group, 288, 128, "one", contour);
    expect(stars).toHaveLength(n);
    const changed = layout(group.reverse().map(p => ({ ...p, direct: 0 })), 288, 128, "one", contour);
    expect(stars.map(({ x, y, id, links }) => [x, y, id, links]))
      .toEqual(changed.map(({ x, y, id, links }) => [x, y, id, links]));
    expect(stars.every(({ x, y, id }) => nearest(stars, x, y)?.id === id)).toBe(true);
    expect(stars.every(s => s.links.every(index => stars[index] && stars[index] !== s))).toBe(true);
    if (n === 4) expect(stars.map(s => s.links)).toEqual([[1], [2, 3], [0], []]);
  }
  expect(layout(points, 288, 128, "one")).not.toEqual(layout(points, 288, 128, "two"));
});

it("uses the Picks outline without fetching cover images behind a linked entry and keeps the stars as a cancel button", async () => {
  const handlers = props();
  const onEntry = vi.fn();
  const loadEntry = vi.fn((_id: string, _signal?: AbortSignal) => new Promise<WordEntry>(() => {}));
  const illustratedPage = { ...page, topics: [{ ...topics[0], slug:"dilum-nl-cafe", thumbnail:"/api/preview/art?slug=dilum-nl-cafe&v=v1" }, topics[1]] };
  const map = (selectedEntry?: string) =>
    <WordMap {...handlers} page={illustratedPage} onEntry={onEntry} selectedEntry={selectedEntry} loadEntry={loadEntry} />;
  const view = render(map("one"));
  const icon = () => view.container.querySelector("[data-topic] .lucide-coffee");
  expect(view.container.querySelector("[data-topic] img")).toBeNull();
  expect(icon()).toHaveAttribute("aria-hidden", "true");
  const cancel = button("Закрыть");
  expect(cancel.querySelectorAll("svg path")).toHaveLength(3);
  expect(cancel.querySelector(".lucide-x")).toBeNull();
  await userEvent.click(cancel);
  expect(onEntry).toHaveBeenCalledWith(null);
  view.rerender(map());
  expect(loadEntry.mock.calls[0][1]?.aborted).toBe(true);
  const loaded = icon();
  expect(loaded).toBeInTheDocument();
  view.rerender(map("two"));
  expect(icon()).toBe(loaded);
});

it("retains the meanings heading for screen readers without a visible list header", () => {
  render(<WordMap {...props()} page={detail} />);
  const heading = screen.getByRole("heading", { name: "Значения", level: 2 });
  expect(heading).toHaveClass("sr-only");
  expect(heading.closest("header")).toBeNull();
  expect(button(/term.*een/)).toBeVisible();
});

it("keeps the guide sparse as more meanings fill the sky", () => {
  const guide = [[8, 24, 31, 72, 81, 80], [31, 72, 52, 18]];
  const points = Array.from({ length: 60 }, (_, i) => ({ ...entries[0], id: String(i).padStart(2, "0") }));
  const stars = layout(points, 288, 152, "topic", guide);
  expect(stars.flatMap(s => s.links)).toEqual([1, 2, 3]);
  expect(stars.filter(s => s.node?.anchor)).toHaveLength(4);
  expect(stars.filter(s => s.node?.main)).toHaveLength(2);
  expect(stars.every(s => s.x > 0 && s.x < 288 && s.y > 0 && s.y < 152)).toBe(true);
  expect(stars.every(s => nearest(stars, s.x, s.y)?.id === s.id)).toBe(true);
  const trace = (values: typeof stars) => values.slice(0, 4).map(s => [s.x, s.y, s.links]);
  expect(trace(stars)).toEqual(trace(layout(points.slice(0, 4), 288, 152, "topic", guide)));
  expect(layout(points, 288, 152, "unguided").flatMap(s => s.links).length).toBeLessThan(12);
  expect(layout(points, 288, 152).flatMap(s => s.links)).toEqual([]);
});

it("only requests the selected meaning's history when expanded and reuses it until dismissal", async () => {
  const loadHistory = vi.fn().mockResolvedValue({
    id: "one", more: false, next: { direct: "2099-12-29T15:00:00Z" },
    events: [
      { at: "2026-02-01T10:00:00Z", grade: 2, direction: "reverse" },
      { at: "2026-02-01T08:30:00Z", grade: 3, direction: "direct" },
      { at: "2026-01-31T12:00:00Z" },
    ],
  });
  render(<WordMap {...props()} page={detail} onEntry={vi.fn()} selectedEntry="one" loadHistory={loadHistory} />);
  const user = userEvent.setup();
  const toggle = button("История");
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(loadHistory).not.toHaveBeenCalled();
  await user.click(toggle);
  const event = await screen.findByText("Трудно");
  expect(event.closest("li")).toHaveTextContent("Могу назвать слово");
  expect(screen.getByText("Хорошо").closest("li")).toHaveTextContent("Понимаю слово");
  expect(screen.getByText("Начало изучения")).toBeVisible();
  expect(screen.getByText("Следующее повторение")).toBeVisible();
  expect(loadHistory).toHaveBeenCalledWith("one", expect.any(AbortSignal));
  await user.click(toggle);
  expect(screen.queryByText("Трудно")).toBeNull();
  await user.click(toggle);
  expect(loadHistory).toHaveBeenCalledTimes(1);
});

it("leaves an untouched meaning free of an empty history control", () => {
  const entry = { ...entries[0], direct: 0 as const, reverse: 0 as const };
  render(<WordMap {...props()} page={{ ...detail, entries: [entry] }} onEntry={vi.fn()} selectedEntry="one" />);
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.queryByRole("button", { name: "История" })).toBeNull();
});

it("cancels a collapsed read and keeps retry and error handling inside the card", async () => {
  const loadHistory = vi.fn()
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce({ id: "unrelated", events: [], next: {} })
    .mockResolvedValueOnce({ id: "one", events: [], next: {}, more: false });
  render(<WordMap {...props()} page={detail} onEntry={vi.fn()} selectedEntry="one" loadHistory={loadHistory} />);
  const user = userEvent.setup();
  await user.click(button("История"));
  await user.click(button("История"));
  expect(loadHistory.mock.calls[0][1].aborted).toBe(true);
  await user.click(button("История"));
  expect(await screen.findByText("Не удалось загрузить историю.")).toBeVisible();
  expect(within(screen.getByRole("dialog")).getByText("een")).toBeVisible();
  await user.click(button("Повторить"));
  expect(await screen.findByText("Оценок пока нет.")).toBeVisible();
  expect(screen.queryByText("Следующее повторение")).toBeNull();
});

it("uses outlines for topical and grouped lists and keeps the color cover on the detail page", async () => {
  const topic = {...topics[0], slug:"dilum-nl-supermarkt", thumbnail:"/api/preview/art?slug=dilum-nl-supermarkt&v=v1"};
  const personal = {...topics[1], personal:true};
  const levels = [
    {key:"A1", label:"A1", known:1, total:2, topicIds:[topic.id]},
    {key:"A2", label:"A2", known:1, total:1, topicIds:[]},
    {key:"personal", label:"Private", known:1, total:1, topicIds:[personal.id]},
  ];
  const view = render(<WordMap {...props()} page={{...page, levels, topics:[topic, personal]}}/>);
  const icon = () => button(/Test A/).querySelector('svg[viewBox="0 0 32 32"]');
  expect(icon()).toHaveAttribute("fill", "none");
  expect(button(/Test B/).querySelector("img, .lucide-book-open")).toBeNull();
  fireEvent.click(button("Уровни"));
  fireEvent.click(button(/^A1/));
  expect(icon()).toHaveAttribute("stroke", "currentColor");
  expect(view.container.querySelector("[data-topic] img")).toBeNull();
  view.rerender(<WordMap {...props()} page={{...detail, topic}}/>);
  expect(screen.getByRole("heading",{name:topic.title}).querySelector("img")?.src).toContain(topic.thumbnail);
});
