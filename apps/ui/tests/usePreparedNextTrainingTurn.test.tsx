import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { usePreparedNextTrainingTurn } from "@/components/training/v2/usePreparedNextTrainingTurn";
import type { WordContextLoadResult } from "@/lib/training/wordContextPrompt";
import type { TrainingMode, TrainingWord } from "@/lib/types";
import { singleSenseEntry, singleSenseGroup } from "./platformV2TrainingFixture";

const read = vi.hoisted(() => ({ context: vi.fn(), lookup: vi.fn(), reserve: vi.fn(), audio: vi.fn() }));
vi.mock("@/lib/training/wordContextPrompt", () => ({ loadWordContextPrompt: read.context }));
vi.mock("@/lib/platform/platformV2TrainingClient", () => ({ prefetchPlatformV2TrainingEntry: read.lookup }));
vi.mock("@/lib/platform/platformV2TrainingMediaClient", () => ({ preloadPlatformV2Audio: read.audio }));
vi.mock("@/lib/translation/dictionaryTranslationEvents", () => ({ onDictionaryTranslationReady: () => () => {} }));
vi.mock("@/lib/platform/platformV2TrainingPreparationClient", () => ({ preparePlatformV2TrainingEntry: vi.fn() }));
vi.mock("@/lib/platform/trainingCurrentCardClient", () => ({ reserveNextTrainingCard: read.reserve }));

const mode = "definition-to-word";
const enabledModes: TrainingMode[] = [mode];
const entry = { ...singleSenseEntry, sourceVersion: 1, card: { ...singleSenseEntry.card!, cardTypeId: mode } };
const currentWord: TrainingWord = { id: "current", headword: "brief", mode, isFirstEncounter: false, raw: {} };
const selectNext = async (): Promise<TrainingWord> => ({ ...currentWord, id: entry.entryId, headword: "hand" });
const lookup = { state: "ready", group: { ...singleSenseGroup, entries: [entry] }, entry };
const example = entry.contentNodes[1];
const context = {
  state: "ready" as const,
  prompt: { text: example.translations[0].text!, sourceText: example.text,
    contentNodeId: example.contentNodeId, sourceTextFingerprint: example.sourceTextFingerprint },
};

function renderNextTurn() {
  return renderHook(({ owner, session }) => usePreparedNextTrainingTurn({
    cacheOwnerId: owner, reserveSessionId: session, wordInContext: true,
    currentWord, currentMode: mode, enabledModes, contentLanguageCode: "nl", translationTargetLanguageCode: "en",
    queueTurn: "new", cardFilter: "both", reviewCounter: 0, newReviewRatio: 2, selectNext,
  }), { initialProps: { owner: "owner", session: "run" } });
}

beforeEach(() => {
  vi.resetAllMocks();
  read.lookup.mockResolvedValue(lookup);
  read.audio.mockResolvedValue("audio");
  read.reserve.mockResolvedValue({ permitId: "next", expiresAt: new Date(Date.now() + 60_000).toISOString(), runGeneration: 1 });
});

test("reserves a complete Translation card after reading the latched example and direction", async () => {
  let finish!: (value: WordContextLoadResult) => void;
  read.context.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { result } = renderNextTurn();
  await waitFor(() => expect(read.context).toHaveBeenCalledOnce());
  expect(read.context).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "run", entryId: entry.entryId, background: true }));
  expect(read.reserve).not.toHaveBeenCalled();
  expect(result.current.peekReservation(`current:${mode}`)).toBeNull();
  await act(async () => finish(context));
  expect(read.lookup).toHaveBeenCalledWith(expect.objectContaining({ cardTypeId: mode, bypassCache: true }));
  expect(read.reserve).toHaveBeenCalledExactlyOnceWith("owner", {
    sessionId: "run", entryId: entry.entryId, cardTypeId: mode, sourceVersion: 1, stateRevision: "state-1",
  }, expect.any(AbortSignal));
  expect(result.current.peekReservation(`current:${mode}`)?.reserved.wordContext).toMatchObject({ context, lookup });
});

test("keeps reading a pending overlay in the background without requesting generation again", async () => {
  vi.useFakeTimers();
  try {
    read.context.mockResolvedValueOnce({ state: "translation-pending" })
      .mockResolvedValueOnce({ state: "translation-pending" }).mockResolvedValue(context);
    const { result } = renderNextTurn();
    await act(async () => { await vi.advanceTimersByTimeAsync(3999); });
    expect(read.reserve).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(read.context.mock.calls.map(([input]) => input.readOnly)).toEqual([false, true, true]);
    expect(result.current.peekReservation(`current:${mode}`)?.reserved.wordContext?.context).toBe(context);
  } finally { vi.useRealTimers(); }
});

test("does not expose the prepared Translation card when the server declines the reservation", async () => {
  read.context.mockResolvedValue(context);
  read.reserve.mockRejectedValue(new Error("current_card_http_403"));
  const { result } = renderNextTurn();
  await waitFor(() => expect(read.reserve).toHaveBeenCalledOnce());
  expect(result.current.peekReservation(`current:${mode}`)).toBeNull();
});

test("does not reserve or warm a context snapshot whose example fingerprint differs from the training projection", async () => {
  read.context.mockResolvedValue({ ...context, prompt: { ...context.prompt, sourceTextFingerprint: "older" } });
  const { result } = renderNextTurn();
  await waitFor(() => expect(read.lookup).toHaveBeenCalledOnce());
  let prepared;
  act(() => { prepared = result.current.consumeForCard(`current:${mode}`)?.wordContextReady; });
  expect(await prepared).toBeNull();
  expect(read.reserve).not.toHaveBeenCalled();
});

test.each([{ owner: "owner", session: "other-run" }, { owner: "other-owner", session: "run" }])(
  "discards late preparation across a change to $owner/$session, including the same card key",
  async replacement => {
    let finish!: (value: WordContextLoadResult) => void;
    read.context.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockImplementation(() => new Promise(() => {}));
    const { result, rerender } = renderNextTurn();
    await waitFor(() => expect(read.context).toHaveBeenCalledOnce());
    rerender(replacement);
    await waitFor(() => expect(read.context).toHaveBeenCalledTimes(2));
    expect(read.context.mock.calls[0][0].signal.aborted).toBe(true);
    await act(async () => finish(context));
    expect(result.current.peekReservation(`current:${mode}`)).toBeNull();
    expect(read.lookup).not.toHaveBeenCalled();
    expect(read.reserve).not.toHaveBeenCalled();
  },
);
