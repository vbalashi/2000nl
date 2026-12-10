// @vitest-environment node
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { afterEach, expect, test, vi } from "vitest";
import {
  deliverPendingTrainingGrade, persistTrainingGrade, readPendingTrainingGrade, readSettledTrainingGrade,
  type PendingTrainingGrade, type TrainingGradeLane,
} from "@/lib/training/trainingGradeOutbox";

vi.mock("@/lib/platform/platformV2Http", () => ({
  platformV2AuthenticatedJsonHeaders: async () => ({ "content-type": "application/json" }),
}));
vi.mock("@/lib/platform/platformFetchWithTimeout", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/platform/platformFetchWithTimeout")>();
  return { ...actual, withPlatformRequestTimeout: <T>(run: (signal: AbortSignal) => Promise<T>) =>
    actual.withPlatformRequestTimeout(run, undefined, 250) };
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

function gradeFor(lane: TrainingGradeLane): PendingTrainingGrade {
  const command = { clientEventId: "original-event", trainingSessionId: "run", reviewResult: "success" as const };
  const target = { kind: "training-exercise" as const, targetId: "second", stateRevision: "revision" };
  const exercise = { ...command, actionId: "review-exercise" as const };
  let request: PendingTrainingGrade["request"];
  if (lane === "ordinary") {
    request = { ...command, actionId: "review-card", target: { kind: "sense-card",
      entryId: "second", cardTypeId: "word-to-definition", stateRevision: "revision" } };
  } else if (lane === "idiom") {
    request = { ...exercise, target: { ...target, family: lane, direction: "direct" } };
  } else {
    request = { ...exercise, target: { ...target, family: lane, direction: "recall" } };
  }
  return { request, transitionId: "transition" };
}

test.each(["ordinary", "idiom", "translation"] as const)("%s releases delivery after stalled receipt bodies and retries the original grade", async lane => {
  const held = new Set<string>();
  vi.stubGlobal("navigator", { locks: { request: async (name: string, ...args: unknown[]) => {
    const run = args.at(-1) as (lock: object | null) => Promise<unknown>;
    if (held.has(name)) return run(null);
    held.add(name);
    try { return await run({}); } finally { held.delete(name); }
  } } });
  const grade = gradeFor(lane);
  const attempts: Array<{ path: string; event: string }> = [];
  const closed: string[] = [];
  let connected = false;
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const { clientEventId } = JSON.parse(raw);
    attempts.push({ path: req.url!, event: clientEventId });
    res.setHeader("content-type", "application/json");
    if (!connected) {
      res.on("close", () => closed.push(req.url!));
      res.write("{"); // Send 200 and part of the JSON. Both connections stay open until aborted.
      return;
    }
    res.end(JSON.stringify({
      contractVersion: "platform-action-v2", actionId: grade.request.actionId, clientEventId, accepted: true,
      exercise: { targetId: "second", targetKey: "key", family: lane, direction: lane === "idiom" ? "direct" : "recall",
        state: { stateRevision: "revision", fsrsReps: 1, fsrsLapses: 0, seenCount: 1, successCount: 1,
          fsrsEnabled: true, hidden: false, inLearning: false, lastResult: "success" } },
    }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const networkFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (path: string, init: RequestInit) => networkFetch(new URL(path, origin), init));
  try {
    expect(await persistTrainingGrade("learner", grade)).toBe("saved");
    const result = vi.fn();
    await deliverPendingTrainingGrade("learner", result, lane);
    expect(result).toHaveBeenLastCalledWith({ kind: "pending", grade });
    const mutation = "/api/platform/v2/actions";
    await vi.waitFor(() => expect(closed).toEqual([mutation, mutation + "/reconcile"]));
    expect(held.size).toBe(0);
    expect(readPendingTrainingGrade("learner", lane)).toEqual(grade);
    connected = true;
    await deliverPendingTrainingGrade("learner", result, lane);
    expect(attempts.map(call => call.path)).toEqual([mutation, mutation + "/reconcile", mutation]);
    expect(attempts.every(call => call.event === grade.request.clientEventId)).toBe(true);
    expect(readPendingTrainingGrade("learner", lane)).toBeNull();
    expect(readSettledTrainingGrade("learner", lane)).toEqual([{ kind: "accepted", grade }]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
