// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { useDailyExerciseAllowance } from "@/components/training/useDailyExerciseAllowance";
import { parseDailyExerciseAllowance, publishExerciseAllowanceChange } from "@/lib/training/dailyExerciseAllowance";

const { rpc, read } = vi.hoisted(() => ({ rpc: vi.fn(), read: vi.fn() }));

vi.mock("@/lib/supabaseClient", () => ({ supabase: { rpc } }));

const lastTurn = { limit: 20, used: 19, remaining: 1, resetsAt: "2099-06-14T02:00:00Z" };
beforeEach(() => {
  rpc.mockReset().mockReturnValue({ abortSignal: read });
  read.mockReset().mockResolvedValue({ data: lastTurn });
});

test("accepts unlimited and a reduced limit below usage", () => {
  expect(parseDailyExerciseAllowance(null)).toBeNull();
  expect(parseDailyExerciseAllowance({ ...lastTurn, limit: 10, remaining: 0 })).toEqual({
    ...lastTurn, limit: 10, remaining: 0,
  });
  expect(() => parseDailyExerciseAllowance({ ...lastTurn, remaining: -1 })).toThrow();
});

test("stops display on the last accepted exercise immediately and refreshes after an upgrade", async () => {
  const { result } = renderHook(() => useDailyExerciseAllowance("learner"));
  await waitFor(() => expect(result.current.allowance).toEqual(lastTurn));
  read.mockImplementation(() => new Promise(() => {}));
  const accepted = { userId: "learner", eventId: "event-1", exhausted: false };

  act(() => publishExerciseAllowanceChange({ ...accepted, userId: "other" }));
  expect(result.current.exhausted).toBe(false);
  act(() => {
    publishExerciseAllowanceChange(accepted);
    publishExerciseAllowanceChange(accepted);
  });
  expect(result.current.allowance).toEqual({ ...lastTurn, remaining: 0, used: 20 });
  expect(result.current.exhausted).toBe(true);
  expect(rpc).toHaveBeenCalledTimes(2);

  read.mockResolvedValue({ data: null });
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.allowance).toBeNull());
  expect(result.current.exhausted).toBe(false);
});

test("honors an exhaustion rejection when the last read is stale", async () => {
  const { result } = renderHook(() => useDailyExerciseAllowance("learner"));
  await waitFor(() => expect(result.current.allowance).toEqual(lastTurn));
  read.mockImplementation(() => new Promise(() => {}));

  act(() => publishExerciseAllowanceChange({ userId: "learner", eventId: "event-2", exhausted: true }));

  expect(result.current.exhausted).toBe(true);
  expect(result.current.allowance?.resetsAt).toBe(lastTurn.resetsAt);
});
