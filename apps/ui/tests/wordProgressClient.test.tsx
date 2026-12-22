import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { appDestinationUrl, progressLocation, type ProgressLocation } from "@/components/navigation/appDestination";
import { progressPath, readRun, topicDraft, writeRun } from "@/components/words/progressClient";
import { TrainingCompletion } from "@/components/training/v2/TrainingCompletion";
import { useWordProgress } from "@/components/words/useWordProgress";
import type { WordPage } from "@/components/words/types";
import { useRetainedAccountRead } from "@/lib/training/activity/useRetainedAccountRead";

vi.mock("@/lib/i18n/useInterfaceLanguage", () => ({ useInterfaceLanguage: () => "ru" }));

vi.mock("@/lib/training/activity/useRetainedAccountRead", () => ({ useRetainedAccountRead: vi.fn() }));

const goal = { key: "personal", label: "Мои коллекции", section: "Свои слова", total: 4, known: 2 };
const topic = { id: "list", title: "Lijst", personal: true, known: 2, total: 4 };
const page: WordPage = { goal, version: "before", topics: [topic], topic, points: [], goals: [goal] };
const options = () => ({
  enabled: true, owner: "first", language: "nl", destination: "statistics" as const,
  progress: { view: "words" as const, goal: goal.key, topic: topic.id }, onNavigate: vi.fn(),
  sessionId: "session", sessionDraft:topicDraft(topic), sessionName:topic.title, lists: [{value: "user:list", label: "Lijst"}],
  inSession: false, finished: false, blocked: false,
  launch: vi.fn(async () => "started" as const), exit: vi.fn(),
});

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.mocked(useRetainedAccountRead).mockReturnValue({status:"ready", value:page, refreshing:false, refreshFailed:false});
});

test("word links preserve unrelated state, with a clean legacy statistics URL and no leaking topic", () => {
  const base = "https://example.test/?collections=1&keep=ok#test";
  const location = {view:"words", goal:"personal", topic:"list", entry:"entry"} as const;
  const url = new URL(appDestinationUrl(base, "statistics", location), base).href;
  expect(progressLocation(url)).toEqual(location);
  const old = appDestinationUrl(url, "statistics", {view:"statistics"});
  expect(old).toBe("/?collections=1&keep=ok&destination=statistics#test");
  expect(progressLocation(new URL(old, base).href)).toEqual({view:"statistics"});
  expect(appDestinationUrl(url, "training")).toBe("/?collections=1&keep=ok#test");
  expect(progressPath("nl", "uA2", "topic", "entry", "history"))
    .toBe("/api/training/word-progress?language=nl&goal=uA2&view=history&topic=topic&entry=entry");
  expect(progressPath("nl", "uA2", "topic", "entry", "map"))
    .toBe("/api/training/word-progress?language=nl&goal=uA2&view=map&topic=topic&entry=entry");
});

test("a short session uses a live list of the right kind and both directions", () => {
  expect(topicDraft(topic)).toMatchObject({
    modes:["word-to-definition","definition-to-word"], sessionSize:15,
    listValue:"user:list", scenarioId:"understanding", materialMode:"collection",
  });
  expect(topicDraft({...topic, personal:false}).listValue).toBe("curated:list");
  expect(topicDraft({id:"pick", personal:false}, ["word-to-definition"])).toMatchObject({
    listValue:"curated:pick", modes:["word-to-definition"], sessionSize:15,
  });
  expect(topicDraft(topic, undefined, 25).sessionSize).toBe(25);
  expect(topicDraft(topic, []).modes).toEqual([]);
});

test("return navigation is scoped to the run and stores no learning progress", () => {
  writeRun("run", {id:"session", target:{goal:"personal", topic:"list"}});
  expect(readRun("run", "session")).toEqual({id:"session", target:{goal:"personal", topic:"list"}});
  expect(readRun("run", "another")).toBeUndefined();
  window.sessionStorage.setItem("run", "{");
  expect(readRun("run", "session")).toBeUndefined();
});

test("tab and goal selection are scoped to this account and language", () => {
  const props = options();
  const {result,rerender} = renderHook(useWordProgress, {initialProps:props as Parameters<typeof useWordProgress>[0]});
  act(() => result.current.map!.saveGoal("combined"));
  rerender({...props,progress:{view:"statistics"}});
  rerender({...props,destination:"training"});
  result.current.navigate("statistics");
  expect(props.onNavigate).toHaveBeenLastCalledWith("statistics", {view:"statistics"});
  expect(result.current.map!.goal).toBe("combined");
  for (const [owner,language] of [["second","nl"],["first","fr"]]) {
    rerender({...props,destination:"training",owner,language});
    expect(result.current.map!.goal).toBe("uA2");
    result.current.navigate("statistics");
    expect(props.onNavigate).toHaveBeenLastCalledWith("statistics", {view:"words", goal:"uA2"});
  }
});

test("switching from Statistics opens My Words with the saved goal in the URL", () => {
  const props = options();
  window.localStorage.setItem("2000nl:words:first:nl:goal", "knm");
  const { result } = renderHook(() => useWordProgress({ ...props, progress: { view: "statistics" } }));

  result.current.map!.navigate({ view: "words" });
  expect(props.onNavigate).toHaveBeenCalledWith("statistics", { view: "words", goal: "knm" });
});

test("a server-confirmed goal corrects the deep link without changing the saved goal", () => {
  const props = options();
  const progress: ProgressLocation = { view: "words", topic: "work", entry: "meaning" };
  window.localStorage.setItem("2000nl:words:first:nl:goal", "uA2");
  const { result, rerender } = renderHook((route: ProgressLocation) =>
    useWordProgress({ ...props, progress: route }), { initialProps: progress });

  result.current.map!.confirmGoal("knm");
  expect(props.onNavigate).toHaveBeenLastCalledWith("statistics", { ...progress, goal: "knm" }, "replace");
  expect(result.current.map!.goal).toBe("uA2");

  rerender({ ...progress, goal: "knm" });
  result.current.map!.confirmGoal("knm");
  expect(props.onNavigate).toHaveBeenCalledOnce();
});

test("returning from a linked topic preserves the goal until it is explicitly selected", () => {
  const props = options();
  const preference = "2000nl:words:first:nl:goal";
  window.localStorage.setItem(preference, "knm");
  const { result, rerender } = renderHook((progress: ProgressLocation) =>
    useWordProgress({ ...props, progress }), { initialProps: props.progress as ProgressLocation });
  const overview: ProgressLocation = { view: "words", goal: goal.key };

  result.current.map!.navigate(overview);
  expect(props.onNavigate).toHaveBeenCalledExactlyOnceWith("statistics", overview);
  rerender(overview);
  expect(result.current.map!.goal).toBe("knm");
  expect(window.localStorage.getItem(preference)).toBe("knm");

  act(() => result.current.map!.saveGoal(goal.key));
  expect(result.current.map!.goal).toBe(goal.key);
  expect(window.localStorage.getItem(preference)).toBe(goal.key);
  expect(props.onNavigate).toHaveBeenCalledOnce();
});

test("reloading a paused session shows started meanings for the selected topic and returns to it", async () => {
  const props = options();
  const hook = renderHook(() => useWordProgress(props));
  props.launch.mockImplementationOnce(async () => { hook.result.current.onStart("session"); return "started"; });
  await act(async () => { await hook.result.current.map!.onLaunch(page); });
  expect(props.onNavigate).toHaveBeenCalledWith("training");
  hook.unmount();
  vi.mocked(useRetainedAccountRead).mockImplementation(path => ({
    status:"ready", value:path.includes("view=coverage") ? {id:topic.id, started:3, total:4, known:1} : page,
    refreshing:false, refreshFailed:false,
  }));
  const browsing = renderHook(() => useWordProgress(props));
  expect(props.launch).toHaveBeenCalledOnce();
  expect(readRun("2000nl:words:first:nl:run", "session")?.target).toEqual({goal:goal.key,topic:topic.id});
  browsing.unmount();
  const finished = renderHook(() => useWordProgress({...props,destination:"training",inSession:true,finished:true}));
  render(<TrainingCompletion completedCount={5} interfaceLanguage="ru" wordResult={finished.result.current.result}
    onExit={finished.result.current.returnToTopic} returnLabel={finished.result.current.returnLabel}/>);
  expect(screen.getByText("Начато 3 из 4")).toBeVisible();
  expect(screen.queryByText(/Мои коллекции/)).toBeNull();
  fireEvent.click(screen.getByText("К коллекции «Lijst»"));
  expect(props.exit).toHaveBeenCalledOnce();
  expect(props.onNavigate).toHaveBeenLastCalledWith("statistics", props.progress);
});

test("returns to the original topic when the completed session's score cannot be loaded", async () => {
  const props = options();
  const active = renderHook(() => useWordProgress(props));
  props.launch.mockImplementationOnce(async () => { active.result.current.onStart("session"); return "started"; });
  await act(async () => { await active.result.current.map!.onLaunch(page); });
  active.unmount();

  vi.mocked(useRetainedAccountRead).mockReturnValue({status:"error"});
  const finished = renderHook(() => useWordProgress({...props,destination:"training",inSession:true,finished:true}));
  expect(finished.result.current.fromTopic).toBe(true);
  render(<TrainingCompletion completedCount={5} interfaceLanguage="ru" wordResult={finished.result.current.result}
    onExit={finished.result.current.returnToTopic} returnLabel={finished.result.current.returnLabel}/>);
  expect(screen.getByRole("button", {name:/Повторить/})).toBeVisible();
  fireEvent.click(screen.getByText("К коллекции «Lijst»"));
  expect(props.exit).toHaveBeenCalledOnce();
  expect(props.onNavigate).toHaveBeenLastCalledWith("statistics", props.progress);
});

test("retains the original topic only when a restart supplies its session ID", async () => {
  const props = options();
  const active = renderHook(() => useWordProgress(props));
  props.launch.mockImplementationOnce(async () => { active.result.current.onStart("session"); return "started"; });
  await act(async () => { await active.result.current.map!.onLaunch(page); });
  active.unmount();

  const { result, rerender } = renderHook((sessionId: string) =>
    useWordProgress({...props,destination:"training",inSession:true,finished:true,sessionId}), {initialProps:"session"});
  result.current.onStart("retry", "session");
  rerender("retry");
  expect(result.current.fromTopic).toBe(true);
  result.current.onStart("new-session", "session");
  rerender("new-session");
  expect(result.current.fromTopic).toBe(false);
});

test("late launch does not replace newer navigation", async () => {
  const props = options();
  const {result,rerender} = renderHook((destination: "statistics"|"library") =>
    useWordProgress({...props,destination}), {initialProps:"statistics" as "statistics"|"library"});
  const started = result.current.map!.onLaunch(page);
  rerender("library");
  await started;
  expect(props.onNavigate).not.toHaveBeenCalled();
});


test("starting a different topic records its own return target when replacing a paused run", async () => {
  const props = options();
  writeRun("2000nl:words:first:nl:run", {id:props.sessionId, target:{goal:goal.key, topic:topic.id}});
  const hook = renderHook(() => useWordProgress(props));
  expect(hook.result.current.fromTopic).toBe(true);
  expect(props.launch).not.toHaveBeenCalled();
  const next = {...page, topic:{...topic, id:"new", title:"New"}};
  props.launch.mockImplementationOnce(async () => { hook.result.current.onStart("new-session"); return "started"; });
  await act(async () => { await hook.result.current.map!.onLaunch(next); });
  expect(props.launch).toHaveBeenCalledWith(next.topic);
  expect(readRun("2000nl:words:first:nl:run", "new-session")?.target).toEqual({goal:goal.key,topic:"new"});
});

test("a direct Pick returns to its own catalog preview across restart, never the map", async () => {
  const props = {...options(), sessionDraft:topicDraft({...topic, personal:false}),
    lists:[{value:"curated:list",label:"Het weer"}], onReturnToPick:vi.fn()};
  const hook = renderHook(() => useWordProgress(props));
  await act(async () => {
    await hook.result.current.launchPick("list", async () => {
      hook.result.current.onStart("session");
      return "started";
    });
  });
  hook.unmount();
  const finished = renderHook(() => useWordProgress({...props,destination:"training",inSession:true,finished:true}));
  expect(finished.result.current.returnLabel).toBe("К подборке «Het weer»");
  finished.result.current.onStart("another", "session");
  const next = renderHook(() => useWordProgress({...props,sessionId:"another",destination:"training",inSession:true,finished:true}));
  expect(next.result.current.returnToTopic()).toBe(true);
  expect(props.onReturnToPick).toHaveBeenCalledExactlyOnceWith("list");
  expect(props.onNavigate).not.toHaveBeenCalled();
});

test("a saved training reserves its source result while loading and never borrows a goal score", () => {
  const props = {...options(), destination:"training" as const, inSession:true, finished:true};
  vi.mocked(useRetainedAccountRead).mockReturnValue({status:"loading"});
  const hook = renderHook(() => useWordProgress(props));
  const result = () => <TrainingCompletion completedCount={5} interfaceLanguage="en" wordResult={hook.result.current.result}
    onExit={props.exit} returnLabel={hook.result.current.returnLabel}/>;
  const view = render(result());
  const title = screen.getByText("Lijst");
  expect(title).toBeVisible();
  expect(view.container.querySelector('[aria-busy="true"]')).not.toBeNull();
  vi.mocked(useRetainedAccountRead).mockReturnValue({status:"ready", value:{started:5,total:18},refreshFailed:false,refreshing:false});
  hook.rerender();
  view.rerender(result());
  expect(screen.getByText("Lijst")).toBe(title);
  expect(screen.getByText("Начато 5 из 18")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Back to home"}));
  expect(props.exit).toHaveBeenCalledOnce();
  expect(props.onNavigate).not.toHaveBeenCalled();
});

test.each([
  ["first starts", "session", 3, true],
  ["reviews only", "session", 0, false],
  ["another run", "unrelated", 3, false],
  ["larger than coverage", "session", 9, false],
  ["missing receipt", "session", null, false],
] as const)("completion shows verified unique starts only: %s", (_, sessionId, count, visible) => {
  vi.mocked(useRetainedAccountRead).mockImplementation(path => ({
    status:"ready", value:path.includes("?session=") ? {sessionId,count}
      : {started:8,total:18}, refreshing:false, refreshFailed:false,
  }));
  const props = {...options(), destination:"training" as const, inSession:true, finished:true};
  const hook = renderHook(() => useWordProgress(props));
  render(<>{hook.result.current.result}</>);
  expect(screen.getByText("Начато 8 из 18")).toBeVisible();
  expect(Boolean(screen.queryByText(/\+\d+ новых/))).toBe(visible);
});
