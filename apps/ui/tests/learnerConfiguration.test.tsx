import React from "react";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LearningLanguageWelcome } from "@/components/onboarding/LearningLanguageWelcome";
import { useLearnerConfiguration } from "@/lib/preferences/learnerConfiguration";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabaseClient", () => ({ supabase: { rpc } }));
afterEach(() => {
  vi.useRealTimers();
  rpc.mockReset();
});

const options = [{ code: "nl", paused: false }, { code: "en", paused: true }];
const response = (data: unknown) => ({ abortSignal: () => Promise.resolve({ data, error: null }) });

test("mandatory steps submit one language and retain choices after a failure", async () => {
 const confirm = vi.fn().mockRejectedValueOnce(new Error("failed")).mockResolvedValue(undefined);
 render(<LearningLanguageWelcome language="en" options={options} translationLanguage="en" onConfirm={confirm} onRetry={vi.fn()} />);
 expect(screen.getByRole("heading", {name:"Choose your interface language"})).toBeVisible();
 fireEvent.click(screen.getByRole("button", {name:"Next"}));
 expect(screen.getByRole("button", {name:"Dutch"})).toBeVisible();
 fireEvent.click(screen.getByRole("button", {name:"Next"}));
 expect(screen.getByRole("heading", {name:"Choose your translation language"})).toBeVisible();
 fireEvent.click(screen.getByRole("button", {name:"Next"}));
 fireEvent.click(screen.getByRole("button", {name:"I’ll explore on my own"}));
 expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
 fireEvent.click(screen.getByRole("button", {name:"Yes, show me"}));
 await waitFor(() => expect(confirm).toHaveBeenLastCalledWith(["nl"], [], {translation:"en", startTour:true}));
});

test("visible sessions refresh language choices and never reopen a confirmed language prompt", async () => {
  vi.useFakeTimers();
  rpc.mockImplementation((name: string) => response(name === "choose_initial_learning_languages_v1"
    ? "saved"
    : { trainingQuestionReminder: true, learningLanguageChoices: options }));
  const { result } = renderHook(() => useLearnerConfiguration("account"));
  await act(async () => {});
  expect(result.current.learningLanguageChoices).toEqual(options);
  await act(async () => { await result.current.confirmLanguages(["nl"]); });
  expect(result.current.learningLanguageChoices).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(result.current.learningLanguageChoices).toBeNull();
});

test("an empty offer still permits the default Dutch language", async () => {
 const confirm=vi.fn().mockResolvedValue(undefined);
 render(<LearningLanguageWelcome language="en" options={[]} translationLanguage="en" onRetry={vi.fn()} onConfirm={confirm}/>);
 fireEvent.click(screen.getByRole("button", {name:"Next"}));
 expect(screen.getByRole("button", {name:"Dutch"})).toBeVisible();
 fireEvent.click(screen.getByRole("button", {name:"Next"}));
 fireEvent.click(screen.getByRole("button", {name:"Next"}));
 fireEvent.click(screen.getByRole("button", {name:"I’ll explore on my own"}));
 await waitFor(()=>expect(confirm).toHaveBeenCalledWith(["nl"],["nl"],{translation:"en",startTour:false}));
});

test("only offered learning languages are searchable and the choice replaces Dutch", async () => {
 const confirm=vi.fn().mockResolvedValue(undefined);
 render(<LearningLanguageWelcome language="en" options={[...options, {code:"it",paused:false}]} translationLanguage="en" onConfirm={confirm} onRetry={vi.fn()}/>);
 fireEvent.click(screen.getByRole("button",{name:"Next"})); fireEvent.click(screen.getByRole("button",{name:"Dutch"}));
 expect(screen.queryByText(/ISO 639/)).toBeNull();
 expect(screen.queryByRole("button",{name:/^French/})).toBeNull();
 fireEvent.change(await screen.findByRole("textbox",{name:"Search languages"}),{target:{value:"Italian"}});
 fireEvent.click(await screen.findByRole("button",{name:/^Italian(?: Italiano)? it$/i}));
 expect(screen.getByRole("button",{name:"Italian"})).toBeVisible();
 fireEvent.click(screen.getByRole("button",{name:"Next"})); fireEvent.click(screen.getByRole("button",{name:"Next"}));
 fireEvent.click(screen.getByRole("button",{name:"I’ll explore on my own"}));
 await waitFor(()=>expect(confirm).toHaveBeenCalledWith(["it"],[],{translation:"en",startTour:false}));
});

test("periodic refresh recovers an empty offer without treating it as a completed choice", async () => {
  vi.useFakeTimers();
  let available: typeof options | null = [];
  rpc.mockImplementation(() => response({ learningLanguageChoices: available }));
  const { result } = renderHook(() => useLearnerConfiguration("pending-account"));
  await act(async () => {});
  expect(result.current.learningLanguageChoices).toEqual([]);
  available = options;
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(result.current.learningLanguageChoices).toEqual(options);
  available = null;
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(result.current.learningLanguageChoices).toBeNull();
});

test("interface catalog failure blocks advancing until a language choice succeeds", async () => {
 const change=vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(undefined);
 render(<LearningLanguageWelcome language="en" options={options} onRetry={vi.fn()} onConfirm={vi.fn()} onInterfaceLanguageChange={change}/>);
 fireEvent.click(screen.getByRole("button",{name:"English"}));
 fireEvent.click(screen.getByRole("menuitemradio",{name:"Русский"}));
 expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
 expect(screen.getByRole("button",{name:"Next"})).toBeDisabled();
 fireEvent.click(screen.getByRole("button",{name:"English"}));
 fireEvent.click(screen.getByRole("menuitemradio",{name:"Nederlands"}));
 await waitFor(()=>expect(screen.getByRole("button",{name:"Next"})).toBeEnabled());
 expect(screen.queryByRole("alert")).toBeNull();
});

test("a collection without a device suggestion requires an explicit translation choice", () => {
  render(<LearningLanguageWelcome language="en" options={options} translationOnly initialLearning="nl"
    initialTranslation="" onConfirm={vi.fn()} onRetry={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Translate into" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
});

test("restart keeps the saved translation outside the shortlist and offers a bounded search", async () => {
  render(<LearningLanguageWelcome language="en" options={options} initialTranslation="is"
    onRetry={vi.fn()} onConfirm={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", {name:"Next"}));
  fireEvent.click(screen.getByRole("button", {name:"Next"}));
  expect(screen.getByText(/OpenAI/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"Icelandic"}));
  expect(screen.getByRole("button", {name:/^Icelandic .*is$/})).toHaveAttribute("aria-current","true");
  expect(screen.queryByText(/ISO 639/)).toBeNull();
  expect(screen.getAllByRole("button").length).toBeLessThan(60);
  fireEvent.change(screen.getByRole("textbox"), {target:{value:"Français"}});
  fireEvent.click(screen.getByRole("button", {name:/^French/}));
  fireEvent.click(screen.getByRole("button", {name:"French"}));
  expect(screen.getByRole("button", {name:/^Icelandic .*is$/})).toBeVisible();
});
