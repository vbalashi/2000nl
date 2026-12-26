import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useGuestCardMedia } from "@/components/guest/useGuestCardMedia";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const noun = { termId: "part-of-speech.zn", messageKey: "partOfSpeech.zn", sourceValue: "zn" };
const verb = { termId: "part-of-speech.ww", messageKey: "partOfSpeech.ww", sourceValue: "ww" };

it("loads part of speech and illustration independently of translation and clears them for the next card", async () => {
  const illustration = { src: `/card-scenes/${"a".repeat(64)}.webp`, provider: "owned", status: "accept" };
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith("&language=ru")) return Response.json({ word: "плавать", definition: null, example: null });
    if (url.includes("cardId=pond")) return Response.json({ partOfSpeech: noun, illustration });
    return Response.json({ partOfSpeech: verb });
  });
  vi.stubGlobal("fetch", fetcher);
  const { result, rerender } = renderHook(({ cardId }) => useGuestCardMedia("example", cardId), {
    initialProps: { cardId: "pond" },
  });
  await waitFor(() => expect(result.current.illustration).toEqual(illustration));
  expect(result.current.partOfSpeech).toEqual(noun);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    "/api/guest/example/media?cardId=pond&kind=details", { signal: expect.any(AbortSignal) },
  );
  expect(result.current.translationStatus).toBeUndefined();

  rerender({ cardId: "swim" });
  expect(result.current.illustration).toBeUndefined();
  await waitFor(() => expect(result.current.partOfSpeech).toEqual(verb));
  act(() => result.current.showTranslation("ru"));
  await waitFor(() => expect(result.current.translation?.word).toBe("плавать"));
  expect(result.current.partOfSpeech).toEqual(verb);
});

it("discards a late details response from the previous topic and card", async () => {
  let finishPrevious: (response: Response) => void = () => { throw new Error("Missing first request"); };
  const previous = new Promise<Response>(resolve => { finishPrevious = resolve; });
  const fetcher = vi.fn()
    .mockReturnValueOnce(previous)
    .mockResolvedValueOnce(Response.json({ partOfSpeech: verb }));
  vi.stubGlobal("fetch", fetcher);
  const { result, rerender } = renderHook(({ slug }) => useGuestCardMedia(slug, "card"), {
    initialProps: { slug: "first" },
  });
  rerender({ slug: "next" });
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
  await waitFor(() => expect(result.current.partOfSpeech).toEqual(verb));
  await act(async () => { finishPrevious(Response.json({ partOfSpeech: noun })); });
  expect(result.current.partOfSpeech).toEqual(verb);
});
