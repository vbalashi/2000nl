import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { StatisticsDestination } from "@/components/navigation/StatisticsDestination";
import { WordGamesContext } from "@/components/navigation/WordGamesContext";
import type { AppDestination, ProgressLocation } from "@/components/navigation/appDestination";
import { ProgressMap, type MapControl } from "@/components/words/ProgressMap";
import type { WordPage } from "@/components/words/types";
import { useWordProgress } from "@/components/words/useWordProgress";
import { useRetainedAccountRead, type AccountReadState } from "@/lib/training/activity/useRetainedAccountRead";
import { authenticatedAccountRequest } from "@/lib/preferences/accountRequest";
import { wordProgress, wordProgressScope } from "@/lib/training/wordProgress";
import en from "@/locales/en.json";
import { useTrainingAvailability } from "@/lib/training/availability/useTrainingAvailability";

vi.mock("@/components/navigation/statistics/AccountStatistics", () => ({ AccountStatistics: () => null }));

vi.mock("@/lib/preferences/accountRequest", () => ({ authenticatedAccountRequest: vi.fn() }));

vi.mock("@/lib/platform/platformV2Http", () => ({ authenticatedJsonHeaders: async () => ({}) }));

vi.mock("@/lib/i18n/useInterfaceLanguage", () => ({ useInterfaceLanguage: () => "ru" }));

vi.mock("@/lib/training/activity/useRetainedAccountRead", () => ({ useRetainedAccountRead: vi.fn() }));
vi.mock("@/lib/training/availability/useTrainingAvailability", () => ({ useTrainingAvailability: vi.fn() }));

const goal = { key: "all", section: "По программе", label: "Все подборки", known: 0, total: 2 };
const topics = ["Werk", "Thuis"].map(title => ({ title, id:title, personal:false, known:0, total:1 }));
const page: WordPage = { goal, goals:[goal], topics, points:[], version:"v1", topic:topics[0] };
const control = (): MapControl => ({
  location: { view:"words", goal:goal.key, topic:topics[0].id },
  confirmGoal:vi.fn(), saveGoal:vi.fn(), navigate:vi.fn(), onLaunch:vi.fn(), blocked:false,
});
const map = (props: MapControl) => <ProgressMap control={props} language="nl" owner="owner" tabs={null} />;
const button = (name: string) => screen.getByRole("button", { name });
const ready = (value: WordPage) => vi.mocked(useRetainedAccountRead).mockReturnValue({
  status:"ready", value, refreshing:false, refreshFailed:false,
});

beforeEach(() => {
  ready(page);
  vi.mocked(useTrainingAvailability).mockReturnValue({status:"loading", reload:vi.fn()});
});

it("keeps the previous map inert while a new topic loads", () => {
  const props = control();
  ready({...page, topic:undefined});
  const view = render(map({...props, location:{view:"words", goal:goal.key}}));
  const row = screen.getByRole("button", {name:/Werk/});
  vi.mocked(useRetainedAccountRead).mockReturnValue({status:"loading"});
  view.rerender(map(props));
  expect(row.closest<HTMLElement>("[data-detail]")?.inert).toBe(true);
  expect(screen.getByText("Загружаем карту…")).toBeInTheDocument();
  ready(page);
  view.rerender(map(props));
  expect(screen.getByRole("heading", {name:"Werk"})).toHaveFocus();
});

it("allows authoritative start while counts load and keeps a late failure out of the next topic", async () => {
  const props = control();
  let resolve!: (value:"failed") => void;
  props.onLaunch = vi.fn(() => new Promise<"failed">(done => { resolve = done; }));
  const view = render(map(props));
  fireEvent.click(button("Тренироваться по теме"));
  expect(button("Запускаем…")).toBeDisabled();
  expect(props.onLaunch).toHaveBeenCalledOnce();
  ready({...page, topic:topics[1]});
  view.rerender(map({...props, location:{...props.location, topic:topics[1].id}}));
  await act(async () => { resolve("failed"); });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(button("Тренироваться по теме")).toBeEnabled();
});

it("starts the chosen topic directly on the first click and never from browsing", async () => {
  const props = control();
  props.onLaunch = vi.fn().mockResolvedValue("started");
  render(map(props));
  expect(props.onLaunch).not.toHaveBeenCalled();
  expect(screen.queryByText(/На паузе|До 5 карточек/)).toBeNull();
  await act(async () => { fireEvent.click(button("Тренироваться по теме")); });
  expect(props.onLaunch).toHaveBeenCalledExactlyOnceWith(page);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("does not offer a start or continuation when no cards are available", () => {
  const props = control();
  vi.mocked(useTrainingAvailability).mockReturnValue({status:"ready", value:{newCards:0,dueToday:0,totalReviews:0,studyDay:"2026-01-01",timezone:"UTC",asOf:"2026-01-01T00:00:00Z"}, refreshing:false, refreshFailed:false, reload:vi.fn()} as ReturnType<typeof useTrainingAvailability>);
  render(map(props));
  expect(screen.getByText("Сейчас нет карточек для тренировки.")).toBeVisible();
  expect(screen.queryByRole("button",{name:/Тренироваться|Продолжить/})).toBeNull();
  expect(props.onLaunch).not.toHaveBeenCalled();
});

it("does not offer launch for a missing source", () => {
  const props = control();
  render(map({...props, canLaunch:() => false}));
  expect(screen.getByText("Источник недоступен")).toBeVisible();
  expect(screen.queryByRole("button",{name:/Тренироваться|Продолжить/})).toBeNull();
  expect(props.onLaunch).not.toHaveBeenCalled();
});

it("does not queue a start through a navigation guard", () => {
  const props = control();
  const view = render(map({...props, blocked:true}));
  expect(button("Тренироваться по теме")).toBeDisabled();
  fireEvent.click(button("Тренироваться по теме"));
  view.rerender(map(props));
  expect(button("Тренироваться по теме")).toBeEnabled();
  expect(props.onLaunch).not.toHaveBeenCalled();
});

it("keeps an explicit retry after a transient failure and removes start on an empty plan", async () => {
  const props = control();
  vi.mocked(props.onLaunch).mockResolvedValueOnce("failed").mockResolvedValueOnce("empty");
  render(map(props));
  await act(async () => { fireEvent.click(button("Тренироваться по теме")); });
  expect(screen.getByRole("alert")).toBeVisible();
  await act(async () => { fireEvent.click(button("Тренироваться по теме")); });
  expect(screen.getByText("Сейчас нет доступных карточек.")).toBeVisible();
  expect(screen.queryByRole("button", {name:"Тренироваться по теме"})).toBeNull();
});

it("can return to the last successful goal after an error without displaying stale counts", () => {
  const props = control();
  ready({...page, topic:undefined});
  const view = render(map({...props, location:{view:"words", goal:goal.key}}));
  vi.mocked(useRetainedAccountRead).mockReturnValue({status:"error"});
  view.rerender(map({...props, location:{view:"words", goal:"knm"}}));
  expect(screen.queryByText("Werk")).toBeNull();
  fireEvent.click(button("К предыдущей цели"));
  expect(props.navigate).toHaveBeenCalledWith({view:"words", goal:goal.key}, "replace");
  expect(props.saveGoal).not.toHaveBeenCalled();
});

it("offers the linked goal as an explicit choice without asking for a new history entry", () => {
  const props = control();
  ready({...page, topic:undefined});
  render(map({...props, goal:"knm", location:{view:"words", goal:goal.key}}));
  fireEvent.click(button("Цель: Все подборки"));
  fireEvent.click(screen.getByRole("menuitemradio", {name:/Все подборки/, checked:true}));
  expect(props.saveGoal).toHaveBeenCalledExactlyOnceWith(goal.key);
  expect(props.navigate).not.toHaveBeenCalled();
});

const knm = { ...goal, key: "knm", label: "Лексика KNM", total: 391 };
const c1 = { ...goal, key: "uC1", label: "До C1", total: 594 };
const preferenceKey = "2000nl:words:owner:nl:goal";

function mapRead(selected: typeof goal): AccountReadState<WordPage> {
  return {
    status:"ready", value:{...page, goal:selected, goals:[knm, c1], topic:undefined}, refreshing:false, refreshFailed:false,
  };
}

function GoalFlow({ initial = knm.key, start = "statistics", deferGoalNavigation }: {
  initial?: string; start?: AppDestination; deferGoalNavigation?: (commit: () => void) => void;
}) {
  const [destination, setDestination] = useState<AppDestination>(start);
  const [progress, setProgress] = useState<ProgressLocation>({view:"words", goal:initial});
  const words = useWordProgress({
    enabled:true, owner:"owner", language:"nl", destination, progress, lists:[],
    onNavigate(next, location) {
      const commit = () => {
        if (location) setProgress(location);
        setDestination(next);
      };
      if (next === "statistics" && location?.view === "words" && location.goal !== progress.goal && deferGoalNavigation) {
        deferGoalNavigation(commit);
      } else commit();
    },
    inSession:false, finished:false, blocked:false, launch:async () => "failed", exit() {},
  });
  return <>
    <button onClick={() => words.navigate("training")}>Тренировка</button>
    <button onClick={() => setProgress({view:"statistics"})}>Browser Back to Statistics</button>
    <button onClick={() => setProgress({view:"words", goal:initial})}>Browser Back to goal</button>
    <StatisticsDestination map={words.map} languageCode="nl" userId="owner" open={destination === "statistics"}
      interfaceLanguage="ru" onStartTraining={() => words.navigate("training")}
      stats={{newWordsToday:0, newCardsToday:0, learningStartedToday:0, graduatedNewWordsToday:0, dailyNewLimit:0,
        reviewWordsDone:0, reviewCardsDone:0, reviewWordsDue:0, reviewCardsDue:0, totalWordsLearned:0, totalWordsInList:0}} />
    {destination === "training" && words.glimpse}
  </>;
}

it("keeps the My Words control through loading, failure, retry and recovery", () => {
  const view = render(<GoalFlow />);
  const read = vi.mocked(useRetainedAccountRead);
  read.mockReturnValue({status:"loading"});
  fireEvent.click(button("Тренировка"));
  const glimpse = screen.getByRole("button", {name:/Мои слова/});
  expect(glimpse).toBeDisabled();
  read.mockReturnValue({status:"error"});
  view.rerender(<GoalFlow />);
  expect(glimpse).toHaveAccessibleName(/Повторить/);
  read.mockReturnValue({status:"loading"});
  fireEvent.click(glimpse);
  expect(read.mock.calls.findLast(([path]) => !path.includes("view=map"))?.[4]).toBe(1);
  expect(glimpse).toBeDisabled();
  read.mockReturnValue(mapRead(knm));
  view.rerender(<GoalFlow />);
  expect(glimpse).toHaveAccessibleName(/Лексика KNM.*0 из 391/);
  expect(glimpse).toBeEnabled();
});

function selectC1(current: string) {
  fireEvent.click(button(`Цель: ${current}`));
  fireEvent.click(screen.getByRole("menuitemradio", {name:/До C1/}));
}

it("keeps KNM on the training screen when switching to C1 fails and the learner returns", () => {
  window.localStorage.setItem(preferenceKey, knm.key);
  vi.mocked(useRetainedAccountRead).mockImplementation(path =>
    path.includes("goal=uC1") ? {status:"error"} : mapRead(knm));
  render(<GoalFlow />);

  selectC1(knm.label);
  expect(screen.getByText("Не удалось обновить прогресс.")).toBeVisible();
  expect(window.localStorage.getItem(preferenceKey)).toBe(knm.key);
  fireEvent.click(button("К предыдущей цели"));
  expect(button("Цель: Лексика KNM")).toBeVisible();
  fireEvent.click(button("Тренировка"));
  expect(screen.getByText("Цель · Лексика KNM")).toBeVisible();
});

it("saves a new explicit choice after its successful map read", () => {
  window.localStorage.setItem(preferenceKey, knm.key);
  let c1Response: AccountReadState<WordPage> = {status:"loading"};
  vi.mocked(useRetainedAccountRead).mockImplementation(path =>
    path.includes("goal=uC1") ? c1Response : mapRead(knm));
  const view = render(<GoalFlow />);

  selectC1(knm.label);
  expect(window.localStorage.getItem(preferenceKey)).toBe(knm.key);
  c1Response = mapRead(c1);
  view.rerender(<GoalFlow />);
  expect(button("Цель: До C1")).toBeVisible();
  expect(window.localStorage.getItem(preferenceKey)).toBe(c1.key);
  fireEvent.click(button("Тренировка"));
  expect(screen.getByText("Цель · До C1")).toBeVisible();
});

it("does not save the goal from a direct link after a successful retry", () => {
  window.localStorage.setItem(preferenceKey, knm.key);
  let c1Response: AccountReadState<WordPage> = {status:"error"};
  vi.mocked(useRetainedAccountRead).mockImplementation(path =>
    path.includes("goal=uC1") ? c1Response : mapRead(knm));
  render(<GoalFlow initial={c1.key} />);

  expect(screen.getByText("Не удалось обновить прогресс.")).toBeVisible();
  expect(window.localStorage.getItem(preferenceKey)).toBe(knm.key);
  c1Response = mapRead(c1);
  fireEvent.click(button("Повторить"));
  expect(button("Цель: До C1")).toBeVisible();
  expect(window.localStorage.getItem(preferenceKey)).toBe(knm.key);
});

it("never keeps the previous topic during an account or language switch", () => {
  const props = control();
  const view = render(map(props));
  expect(screen.getByRole("heading", { name: "Werk" })).toBeVisible();
  vi.mocked(useRetainedAccountRead).mockReturnValue({status:"loading"});
  view.rerender(<ProgressMap control={props} language="nl" owner="other" tabs={null} />);
  expect(screen.queryByText("Werk")).toBeNull();
  expect(screen.getByText("Загружаем карту…")).toHaveClass("sr-only");
  ready(page);
  view.rerender(map(props));
  vi.mocked(useRetainedAccountRead).mockReturnValue({status:"loading"});
  view.rerender(<ProgressMap control={props} language="de" owner="owner" tabs={null} />);
  expect(screen.queryByText("Werk")).toBeNull();
});

it("opens a confirmed personal collection without replacing the saved goal or starting a session", () => {
  const personal = {...topics[0], personal:true, known:6, total:18};
  const props = {...control(), goal:"uA2", onOpenTopicLibrary:vi.fn()};
  ready({...page, topic:personal});
  const view = render(map(props));
  expect(screen.getByRole("status")).toHaveTextContent("Знаю 6 из 18");
  expect(screen.getByRole("status")).toHaveTextContent("12");
  fireEvent.click(screen.getByRole("button", {name:/18 значений/}));
  expect(props.onOpenTopicLibrary).toHaveBeenCalledExactlyOnceWith(personal);
  expect(props.saveGoal).not.toHaveBeenCalled();
  expect(props.onLaunch).not.toHaveBeenCalled();
  vi.mocked(useRetainedAccountRead).mockReturnValue({status:"loading"});
  view.rerender(map({...props, location:{...props.location, topic:"other"}}));
  expect(screen.queryByRole("button", {name:/18 значений/})).toBeNull();
});

it("checks game coverage on confirmed Dutch topic details and launches those exact meanings", async () => {
  const meaning = "11111111-2222-4333-8444-555555555555";
  const props = control();
  const onOpen = vi.fn();
  const visitLibrary = vi.fn();
  const fetchTopic = vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({questions: 5, meanings: 1, groups: [{id:"articles", count:5}]}),
  );
  try {
    ready({...page, topic:undefined});
    const renderMap = (control: MapControl) => <WordGamesContext.Provider value={{active:false, onOpen}}>
      {map(control)}
    </WordGamesContext.Provider>;
    const view = render(renderMap({...props, location:{view:"words", goal:goal.key}}));
    expect(fetchTopic).not.toHaveBeenCalled();

    ready({...page, entries:[{id:meaning, word:"werk", definition:"arbeid", direct:0, reverse:0, topics:[]}]});
    view.rerender(renderMap({...props, onOpenTopicLibrary:visitLibrary}));
    const play = await screen.findByRole("button", {name:"Играть · 5"});
    expect(fetchTopic).toHaveBeenCalledOnce();
    expect(fetchTopic).toHaveBeenCalledWith("/games/topic", expect.objectContaining({
      method:"POST", body:JSON.stringify({ids:[meaning]}),
    }));
    expect(screen.getByText("Ответы в игре не меняют число выученных значений.")).toBeVisible();
    fireEvent.click(play);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith({kind:"topic", name:"Werk", ids:[meaning]});
    expect(props.onLaunch).not.toHaveBeenCalled();
    expect(props.navigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", {name:/библиотек/i}));
    expect(visitLibrary).toHaveBeenCalledExactlyOnceWith(topics[0]);
  } finally { fetchTopic.mockRestore(); }
});

it.each([
  {key:"personal", label:"My collections", action:"Training", savedKey:"personal", savedLabel:"My collections"},
  {key:"combined", label:"Topics and collections", action:"Training", savedKey:"combined", savedLabel:"Topics and collections"},
  {key:"personal", label:"My collections", action:"Statistics", savedKey:"personal", savedLabel:"My collections"},
  {key:"personal", label:"My collections", action:"Browser Back to Statistics", savedKey:"uA1", savedLabel:"Level A1"},
  {key:"personal", label:"My collections", action:"Browser Back to goal", savedKey:"uA1", savedLabel:"Level A1"},
  {key:"personal", label:"My collections", action:"Newer choice", savedKey:"combined", savedLabel:"Topics and collections"},
  {key:"personal", label:"My collections", action:"Failed response", savedKey:"uA1", savedLabel:"Level A1"},
])("handles $action while $key waits for a map response", async ({key, label, action, savedKey, savedLabel}) => {
  const { useRetainedAccountRead: actualRead } = await vi.importActual<typeof import("@/lib/training/activity/useRetainedAccountRead")>("@/lib/training/activity/useRetainedAccountRead");
  vi.mocked(useRetainedAccountRead).mockImplementation(actualRead);
  const a1 = "10000000-0000-4000-8000-000000000001";
  const personal = "10000000-0000-4000-8000-000000000002";
  const meaning = "10000000-0000-4000-8000-000000000003";
  const covers = [{listId:a1, level:"A1", title:"Beginner", subtitle:"A1"}];
  const rows = [{id:meaning, direct:0, reverse:0, lists:[a1, personal], personalLists:[{id:personal, name:"Mine"}]}];
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const request = vi.mocked(authenticatedAccountRequest);
  request.mockImplementation(async (path, owner, init) => {
    expect(owner).toBe("owner");
    const scope = wordProgressScope(new URL(path, "http://localhost").searchParams);
    if (!scope) throw new Error("Invalid word progress URL: " + path);
    if (scope.goal === key && scope.map) {
      await delayed;
      if (action === "Failed response") return new Response(null, {status:503});
    }
    if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return Response.json(wordProgress(rows, covers, scope, en.features.wordProgress.goals));
  });
  window.localStorage.setItem(preferenceKey, "uA1");
  const deferredRoute = vi.fn<(commit: () => void) => void>();
  const view = render(<GoalFlow initial="uA1" deferGoalNavigation={deferredRoute} />);
  try {
    fireEvent.click(await screen.findByRole("button", {name:"Цель: Level A1"}));
    fireEvent.click(screen.getByRole("menuitemradio", {name:new RegExp(label)}));
    expect(button("Цель: Level A1")).toBeVisible();
    const commitRoute = () => {
      const commit = deferredRoute.mock.lastCall?.[0];
      expect(commit).toBeDefined();
      act(() => commit!());
    };
    commitRoute();
    expect(window.localStorage.getItem(preferenceKey)).toBe("uA1");

    if (action === "Statistics") {
      fireEvent.click(button("Статистика"));
    } else if (action.startsWith("Browser Back")) {
      fireEvent.click(button(action));
    } else if (action === "Newer choice") {
      fireEvent.click(button("Цель: Level A1"));
      fireEvent.click(screen.getByRole("menuitemradio", {name:/Topics and collections/}));
      commitRoute();
      await waitFor(() => expect(window.localStorage.getItem(preferenceKey)).toBe("combined"));
    } else {
      fireEvent.click(button("Тренировка"));
    }

    await act(async () => release());
    await waitFor(() => expect(window.localStorage.getItem(preferenceKey)).toBe(savedKey));
    fireEvent.click(button("Тренировка"));
    expect(screen.queryByRole("button", {name:/Цель:/})).toBeNull();
    expect(await screen.findByText("Цель · " + savedLabel)).toBeVisible();

    view.unmount();
    render(<GoalFlow start="training" />);
    expect(await screen.findByText("Цель · " + savedLabel)).toBeVisible();
    expect(request.mock.calls.filter(([path]) => path.includes("view=map") && path.includes("goal=" + key))).toHaveLength(1);
  } finally {
    release();
    request.mockReset();
    window.localStorage.removeItem(preferenceKey);
  }
});
