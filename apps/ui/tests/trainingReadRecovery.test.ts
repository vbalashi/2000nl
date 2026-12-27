import { expect, test, vi } from "vitest";
import { performPlatformV2Lookup } from "@/lib/platform/platformV2LookupService";

const request = { entryId: "entry", intent: "training-review", cardTypeId: "word-to-definition" } as const;
function setup(responses: Array<{ data: unknown; error: unknown; status: number }>) {
  const rpc = vi.fn(() => {
    const response = responses.shift();
    if (!response) throw new Error("unexpected RPC");
    const promise = Promise.resolve(response);
    return Object.assign(promise, { abortSignal: () => promise });
  });
  const supabase = { rpc };
  const context = { kind: "authenticated", auth: { user: { id: "viewer" }, principal: { authKind: "first_party" }, supabase }, service: { supabase } } as any;
  return { rpc, context };
}
const failure = (status: number) => ({ data: null, error: { message: "failure" }, status });
const denied = { data: { error: "entry_not_accessible" }, error: null, status: 200 };

test("retries a transient training read and preserves the authoritative denial", async () => {
  const { rpc, context } = setup([failure(502), denied]);
  expect(await performPlatformV2Lookup(context, request)).toMatchObject({ status: 404, payload: { error: "entry_not_accessible" } });
  expect(rpc).toHaveBeenCalledTimes(2);
});

test("does not retry a permission failure", async () => {
  const { rpc, context } = setup([failure(403)]);
  expect((await performPlatformV2Lookup(context, request)).status).toBe(403);
  expect(rpc).toHaveBeenCalledTimes(1);
});

test("stops after a second transient failure", async () => {
  const { rpc, context } = setup([failure(502), failure(502)]);
  expect(await performPlatformV2Lookup(context, request)).toMatchObject({status:500,payload:{error:"training_read_exhausted"}});
  expect(rpc).toHaveBeenCalledTimes(2);
});
