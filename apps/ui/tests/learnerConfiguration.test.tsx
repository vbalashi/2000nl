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

test("first-run dialog suggests Dutch and only continues with at least one language", async () => {
  const confirm = vi.fn().mockRejectedValueOnce(new Error("failed")).mockResolvedValue(undefined);
  render(<LearningLanguageWelcome language="en" options={options} onConfirm={confirm} />);
  const dutch = screen.getByRole("checkbox", { name: "Dutch" });
  const english = screen.getByRole("checkbox", { name: "English" });
  const next = screen.getByRole("button", { name: "Continue" });
  expect(dutch).toBeChecked();
  expect(english).not.toBeChecked();
  fireEvent.click(dutch);
  expect(next).toBeDisabled();
  fireEvent.click(english);
  fireEvent.click(next);
  expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
  expect(english).toBeChecked();
  fireEvent.click(next);
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
  expect(confirm).toHaveBeenLastCalledWith(["en"]);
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
