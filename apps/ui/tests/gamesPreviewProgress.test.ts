import { afterEach, describe, expect, test, vi } from "vitest";
import {
  dayKey,
  freshProgress,
  parseProgress,
  nextRound,
  packProgress,
  recordAnswer,
} from "@/app/games/progress";

const firstDay = "2026-03-08";
const laterDay = "2026-03-09";
const item = { id: "q1", key: "word1:form" };
const variant = { id: "q2", key: item.key };
const other = { id: "q3", key: "word1:article" };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("game preview progress", () => {
  test("first attempts belong to the item across packs, even when a later answer differs", () => {
    const empty = freshProgress();
    const first = recordAnswer(empty, item, "yes", false, firstDay);
    const second = recordAnswer(first, item, "miss", false, firstDay);
    const progress = recordAnswer(second, other, "hint", false, firstDay);

    expect(empty).toEqual(freshProgress());
    expect(first.difficult).toEqual({});
    expect(progress.seen).toEqual({ q1: true, q3: false });
    expect(packProgress(progress, ["q1", "q1", "q2"])).toEqual({ seen: 1, correct: 1, total: 2 });
    expect(packProgress(progress, ["q3", "q1"])).toEqual({ seen: 2, correct: 1, total: 2 });
    expect(packProgress(progress, [])).toEqual({ seen: 0, correct: 0, total: 0 });
  });

  test("the latest difficulty belongs to the skill and clears on a later unaided answer only", () => {
    const first = recordAnswer(freshProgress(), item, "miss", false, firstDay);
    const next = recordAnswer(first, other, "miss", false, firstDay);
    const hint = recordAnswer(next, variant, "hint", false, firstDay);
    expect(hint.difficult[item.key]).toMatchObject({ id: variant.id, status: "hint", day: firstDay });
    expect(hint.difficult[item.key].at).toBeGreaterThan(hint.difficult[other.key].at);

    const sameDay = recordAnswer(hint, item, "yes", false, firstDay);
    expect(sameDay.difficult).toEqual(hint.difficult);
    const resolved = recordAnswer(sameDay, item, "yes", false, laterDay);
    expect(resolved.difficult).toEqual({ [other.key]: hint.difficult[other.key] });
    expect(resolved.seen).toEqual({ q1: false, q2: false, q3: false });
    expect(first.difficult[item.key].id).toBe(item.id);
  });

  test.each(["miss", "hint", "yes"] as const)("a results-screen retry (%s) cannot change progress", (status) => {
    const progress = recordAnswer(freshProgress(), item, "miss", false, firstDay);
    expect(recordAnswer(progress, item, status, true, laterDay)).toBe(progress);
  });

  test("new rounds use the shared default or explicit length and stop at the available questions", () => {
    const ids = Array.from({length: 17}, (_, i) => String(i));
    expect(nextRound(freshProgress(), ids)).toEqual(ids.slice(0, 15));
    expect(nextRound(freshProgress(), ids, 10)).toEqual(ids.slice(0, 10));
    expect(nextRound(freshProgress(), ids.slice(0, 3), 15)).toEqual(ids.slice(0, 3));
  });

  test("new items come first, then ordered replay cycles with a short tail", () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g", "a"];
    let progress = freshProgress();
    for (let pass = 0; pass < 3; pass++) {
      for (const expected of [ids.slice(0, 5), ["f", "g"]]) {
        expect(nextRound(progress, ids, 5)).toEqual(expected);
        for (const id of expected) {
          progress = recordAnswer(progress, { id, key: id }, "yes", false, firstDay);
        }
      }
    }
    expect(packProgress(progress, ids)).toEqual({ seen: 7, correct: 7, total: 7 });
    expect(nextRound(progress, ids, 2)).toEqual(["a", "b"]);
    expect(nextRound(progress, ids, 0)).toEqual([]);
    expect(nextRound(progress, [], 5)).toEqual([]);
  });

  test("a task shared with another pack is skipped, including a failed first attempt", () => {
    const progress = recordAnswer(freshProgress(), variant, "miss", false, firstDay);
    expect(nextRound(progress, ["q2", "q1", "q3", "q3"])).toEqual(["q1", "q3"]);
  });

  test("the day follows the browser's local calendar", () => {
    vi.useFakeTimers().setSystemTime(new Date(2026, 2, 8, 23, 58));
    expect(dayKey()).toBe(firstDay);
    vi.setSystemTime(new Date(2026, 2, 9, 0, 1));
    expect(dayKey()).toBe(laterDay);
  });
});

describe("server result snapshots", () => {
  test("restores first-attempt results, difficulties and replay order without content", () => {
    const first = recordAnswer(freshProgress(), item, "hint", false, firstDay);
    const second = recordAnswer(first, other, "yes", false, firstDay);
    const progress = recordAnswer(second, item, "yes", false, firstDay);
    expect(parseProgress({ ...progress, title: "Not game progress" })).toEqual(progress);
    expect(parseProgress(freshProgress())).toEqual(freshProgress());
  });

  test("an unavailable or malformed response never looks like a new account", () => {
    const valid = recordAnswer(freshProgress(), item, "miss", false, firstDay);
    const badDay = { ...valid.difficult[item.key], day: "2026-02-31" };
    for (const data of [
      null, {}, [], "{}", { ...valid, seen: { q1: "true" } },
      { ...valid, difficult: { [item.key]: badDay } },
      { ...valid, difficult: { [item.key]: null } },
      { ...valid, seen: {} },
      { ...valid, replayed: { q1: -1 } },
    ]) expect(parseProgress(data)).toBeNull();
  });
});

test("a game spends one question per first answer, including a miss, but corrections are free", () => {
  const allowance = {limit: 7, remaining: 1, used: 6, resetsAt:"2026-12-26T03:00:00Z"};
  const start = parseProgress({...freshProgress(), allowance})!;
  const final = recordAnswer(start, item, "miss", false);
  expect(final.allowance).toEqual({...allowance, remaining:0, used:7});
  expect(recordAnswer(final, item, "yes", true)).toBe(final);
  expect(parseProgress({...start,allowance:{...allowance,remaining:4}})).toBeNull();
  expect(recordAnswer(freshProgress(), item, "yes", false).allowance).toBeUndefined();
});
