import React from "react";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LearningLanguageWelcome } from "@/components/onboarding/LearningLanguageWelcome";
import { useLearnerConfiguration } from "@/lib/preferences/learnerConfiguration";

const rpc = vi.hoisted(() => vi.fn());
const pickerModule = vi.hoisted(() => ({ finishLoading: undefined as (() => void) | undefined }));
vi.mock("@/components/practice/settings/LanguagePicker", async importOriginal => {
  await new Promise<void>(resolve => { pickerModule.finishLoading = resolve; });
  return importOriginal();
});
vi.mock("@/lib/supabaseClient", () => ({ supabase: { rpc } }));
vi.mock("@/lib/languages/languageCatalog", () => {
  const italian = { code: "it", name: "Italian", native: "Italiano" };
  return {
    searchCatalogLanguages: (query: string) => "italian".includes(query.toLowerCase()) ? [italian] : [],
    catalogLanguageLabel: (_language: string, item: typeof italian) => item.name,
  };
});
afterEach(() => {
  vi.useRealTimers();
  rpc.mockReset();
});

const options = [{ code: "nl", paused: false }, { code: "en", paused: true }];
const response = (data: unknown) => ({ abortSignal: () => Promise.resolve({ data, error: null }) });

test("the first deliberate selection goes first and choices survive a failed save", async () => {
  const confirm = vi.fn().mockRejectedValueOnce(new Error("failed")).mockResolvedValue(undefined);
  render(<LearningLanguageWelcome language="en" options={options} onConfirm={confirm} onRetry={vi.fn()} />);
  const next = screen.getByRole("button", { name: "Continue" });
  const dutch = screen.getByRole("checkbox", { name: "Dutch" });
  expect(dutch).toBeChecked();
  fireEvent.click(screen.getByRole("checkbox", { name: "English" }));
  const primary = screen.getByRole("button", { name: "English Change" });
  fireEvent.click(next);
  expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
  expect(primary).toBeVisible();
  expect(dutch).toBeChecked();
  fireEvent.click(next);
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
  expect(confirm).toHaveBeenLastCalledWith(["en", "nl"], []);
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
  expect(await screen.findByRole("checkbox", { name: "German" })).toBeChecked();
  expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
});

test("waits for the catalog without adding content to the welcome, then adds a sixth language", async () => {
  const confirm = vi.fn().mockResolvedValue(undefined);
  const five = ["nl", "en", "de", "es", "fr"].map(code => ({ code, paused: false }));
  render(<LearningLanguageWelcome language="en" options={five} onConfirm={confirm} onRetry={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Add another language" }));
  await waitFor(() => expect(pickerModule.finishLoading).toBeDefined());
  try {
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeVisible();
  } finally {
    pickerModule.finishLoading?.();
  }
  fireEvent.change(await screen.findByRole("textbox", { name: "Search languages" }, { timeout: 5000 }), { target: { value: "Italian" } });
  fireEvent.click(await screen.findByRole("button", { name: /^Italian(?: Italiano)? it$/i }));
  expect(screen.getAllByRole("checkbox")).toHaveLength(6);
  expect(screen.getByRole("checkbox", { name: "Italian" })).toBeChecked();
  expect(screen.queryByRole("button", { name: "Add another language" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Italian Change" }));
  expect(screen.getAllByRole("menuitemradio")).toHaveLength(6);
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Dutch" }));
  fireEvent.click(screen.getByRole("button", { name: "Dutch Change" }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Italian" }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() => expect(confirm).toHaveBeenCalledWith(["it", "nl", "en", "de", "es", "fr"], ["it"]));
}, 12000);

test("limits the starter offer to five tiles and changes the start in the compact menu", async () => {
  const confirm = vi.fn().mockResolvedValue(undefined);
  const fifteen = ["nl", "en", "de", "es", "fr", "it", "sv", "pl", "uk", "tr", "ro", "da", "pt", "el", "ja"];
  render(<LearningLanguageWelcome language="en" options={fifteen.map(code => ({ code, paused: false }))}
    onConfirm={confirm} onRetry={vi.fn()} />);
  expect(screen.getAllByRole("checkbox")).toHaveLength(5);
  fireEvent.click(screen.getByRole("button", { name: "Dutch Change" }));
  expect(screen.getAllByRole("menuitemradio")).toHaveLength(5);
  fireEvent.click(screen.getByRole("menuitemradio", { name: "French" }));
  expect(screen.getByRole("button", { name: "French Change" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() => expect(confirm).toHaveBeenCalledWith(["fr", ...fifteen.slice(0, 4)], []));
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
