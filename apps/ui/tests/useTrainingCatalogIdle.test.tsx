import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useTrainingActiveList } from "@/lib/training/useTrainingActiveList";
import type { ActiveTrainingScope } from "@/lib/types";

const service = vi.hoisted(() => ({
  fetchActiveTrainingScope: vi.fn(),
  fetchAvailableLists: vi.fn(),
  fetchListSummaryById: vi.fn(),
  updateActiveTrainingScope: vi.fn(),
}));
vi.mock("@/lib/trainingService", () => service);
vi.mock("@/lib/events/appEvents", () => ({
  appUserTopic: () => "test",
  subscribeAppEvents: () => () => {},
  subscribeAppEventConnection: () => () => {},
}));

const userId = "11111111-1111-4111-8111-111111111111";
const primary = {id: "primary", type: "user", name: "Primary"};
const original: ActiveTrainingScope = {
  languageCode: "nl", activeListId: primary.id, activeListType: "user",
  activeScenario: "understanding", cardFilter: "both", modesEnabled: ["word-to-definition"],
  newReviewRatio: 2, hasSavedScope: true, isValid: true,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  service.fetchActiveTrainingScope.mockResolvedValue(original);
  service.fetchAvailableLists.mockResolvedValue([primary]);
  service.fetchListSummaryById.mockResolvedValue(primary);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
const advance = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const mount = () => renderHook(() => useTrainingActiveList({userId, language: "nl", showSettings: false}));

test("idle still detects an active scope changed by another tab without a collections event", async () => {
  const view = mount();
  try {
    await advance(5 * 60_000 + 1);
    service.fetchAvailableLists.mockClear();
    await advance(60_000);
    expect(service.fetchAvailableLists).not.toHaveBeenCalled();
    const next = {...primary, id: "other"};
    service.fetchActiveTrainingScope.mockResolvedValue({...original, activeListId: next.id});
    service.fetchListSummaryById.mockResolvedValue(next);
    await advance(60_000);
    expect(service.fetchAvailableLists).toHaveBeenCalledOnce();
    expect(view.result.current.activeList?.id).toBe(next.id);
  } finally { view.unmount(); }
});

test("received selection keeps full safety reconciliation during idle", async () => {
  service.fetchActiveTrainingScope.mockResolvedValue({...original, activeListOwnership: "received"});
  const view = mount();
  try {
    await advance(5 * 60_000 + 1);
    service.fetchAvailableLists.mockClear();
    await advance(60_000);
    expect(service.fetchAvailableLists).toHaveBeenCalledOnce();
  } finally { view.unmount(); }
});

test("first Start waits for wake, detects removed options and recovers after a failed read", async () => {
  const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const wake = () => {
    visible.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    visible.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
  };
  service.fetchAvailableLists.mockResolvedValue([primary, {...primary, id:"removed"}]);
  const view = mount();
  try {
    await advance(1);
    let resolve!: (value: unknown) => void;
    service.fetchAvailableLists.mockImplementationOnce(() => new Promise(ok => { resolve = ok; }));
    wake();
    const starting = view.result.current.ensureFreshCatalogForStart();
    await advance(1);
    await act(async () => resolve([primary]));
    expect(await starting).toBe(false);
    expect(await view.result.current.ensureFreshCatalogForStart()).toBe(true);
    service.fetchAvailableLists.mockRejectedValueOnce(Error("offline")).mockResolvedValue([primary]);
    wake();
    const offline = view.result.current.ensureFreshCatalogForStart();
    await advance(1);
    expect(await offline).toBe(false);
    let fresh = false;
    await act(async () => { fresh = await view.result.current.ensureFreshCatalogForStart(); });
    expect(fresh).toBe(true);
  } finally { view.unmount(); }
});

test("late idle probe cannot supersede a newer selection; queued wake waits for the save", async () => {
  const view = mount();
  try {
    await advance(4 * 60_000 + 1);
    let resolveProbe!: (value: ActiveTrainingScope) => void;
    service.fetchActiveTrainingScope.mockImplementationOnce(() => new Promise(ok => { resolveProbe = ok; }));
    await advance(60_000);
    const next = {...primary, type: "user" as const, id: "new"};
    const nextScope = {...original, activeListId: next.id};
    let resolveSave!: (value: unknown) => void;
    service.updateActiveTrainingScope.mockImplementationOnce(() => new Promise(ok => { resolveSave = ok; }));
    act(() => { void view.result.current.persistListChange(next); });
    window.dispatchEvent(new Event("focus"));
    service.fetchAvailableLists.mockClear();
    await act(async () => resolveProbe({...original, activeListId: "old"}));
    await advance(1);
    expect(service.fetchAvailableLists).not.toHaveBeenCalled();
    service.fetchActiveTrainingScope.mockResolvedValue(nextScope);
    service.fetchListSummaryById.mockResolvedValue(next);
    await act(async () => resolveSave({scope: nextScope, error: null}));
    await advance(1);
    expect(service.fetchAvailableLists).toHaveBeenCalledOnce();
    expect(view.result.current.activeList?.id).toBe(next.id);
  } finally { view.unmount(); }
});

test("wake times out and a retry is independent of the late initial request", async () => {
  const view = mount();
  try {
    await advance(5 * 60_000 + 1);
    let resolve!: (value: unknown) => void;
    service.fetchAvailableLists.mockImplementationOnce(() => new Promise(ok => { resolve = ok; }));
    window.dispatchEvent(new Event("focus"));
    const starting = view.result.current.ensureFreshCatalogForStart();
    await advance(10_001);
    expect(await starting).toBe(false);
    const signal = service.fetchAvailableLists.mock.lastCall?.[2] as AbortSignal;
    expect(signal.aborted).toBe(true);
    let recovered = false;
    await act(async () => { recovered = await view.result.current.ensureFreshCatalogForStart(); });
    expect(recovered).toBe(true);
    await act(async () => resolve([]));
    expect(view.result.current.availableLists).toEqual([primary]);
  } finally { view.unmount(); }
});
