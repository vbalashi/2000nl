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

test("first-run dialog submits the chosen primary first and keeps the choices after a failed save", async () => {
  const confirm = vi.fn().mockRejectedValueOnce(new Error("failed")).mockResolvedValue(undefined);
  render(<LearningLanguageWelcome language="en" options={options} onConfirm={confirm} onRetry={vi.fn()} />);
  const primary = screen.getByRole("combobox", { name: "Which language would you like to start with?" });
  const next = screen.getByRole("button", { name: "Continue" });
  expect(primary).toHaveValue("nl");
  expect(screen.getByRole("checkbox", { name: "English" })).not.toBeChecked();
  fireEvent.change(primary, { target: { value: "en" } });
  const dutch = screen.getByRole("checkbox", { name: "Dutch" });
  expect(dutch).not.toBeChecked();
  fireEvent.click(dutch);
  fireEvent.click(next);
  expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
  expect(primary).toHaveValue("en");
  expect(dutch).toBeChecked();
  fireEvent.click(next);
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
  expect(confirm).toHaveBeenLastCalledWith(["en", "nl"]);
});

test("visible sessions refresh the feature and never reopen a confirmed language prompt", async () => {
  vi.useFakeTimers();
  let enabled = true;
  rpc.mockImplementation((name: string) => response(name === "choose_initial_learning_languages_v1"
    ? "saved"
    : { trainingQuestionReminder: enabled, learningLanguageChoices: options }));
  const { result } = renderHook(() => useLearnerConfiguration("account"));
  await act(async () => {});
  expect(result.current.trainingQuestionReminder).toBe(true);
  expect(result.current.learningLanguageChoices).toEqual(options);
  await act(async () => { await result.current.confirmLanguages(["nl"]); });
  expect(result.current.learningLanguageChoices).toBeNull();
  enabled = false;
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(result.current.trainingQuestionReminder).toBe(false);
  expect(result.current.learningLanguageChoices).toBeNull();
});

test("an empty starter offer keeps the welcome open and retries until a dictionary is available", async () => {
  let available: typeof options = [];
  rpc.mockImplementation(() => response({ trainingQuestionReminder: false, learningLanguageChoices: available }));
  function Welcome() {
    const config = useLearnerConfiguration("new-account");
    return config.learningLanguageChoices && <LearningLanguageWelcome language="en" options={config.learningLanguageChoices}
      onRetry={config.retry} onConfirm={async codes => { await config.confirmLanguages(codes); }} />;
  }
  render(<Welcome />);
  expect(await screen.findByRole("status")).toHaveTextContent("Loading material");
  expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
  available = [{ code: "de", paused: true }];
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("combobox")).toHaveValue("de");
  expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
});

test("periodic refresh recovers an empty offer without treating it as a completed choice", async () => {
  vi.useFakeTimers();
  let available: typeof options | null = [];
  rpc.mockImplementation(() => response({ trainingQuestionReminder: false, learningLanguageChoices: available }));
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
