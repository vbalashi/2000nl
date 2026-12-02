/** @vitest-environment node */
import { expect, it, vi } from "vitest";
import { readAssistantCollectionTerms } from "@/lib/platform/readAssistantCollectionTerms";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/platform/serverSupabase", () => ({
  getPlatformServiceSupabase: () => ({supabase:{rpc:()=>({abortSignal:read})}}),
}));

it.each([null, {}, {groups:[]}, [{term:"bank",candidates:null}], [{term:"bank",candidates:[{}]}],
  [{term:"bank",candidates:[]},{term:"bank",candidates:[]}],
])("keeps an invalid batch result retryable", async value => {
  read.mockResolvedValueOnce({data:value,error:null});
  const result = await readAssistantCollectionTerms("user","nl",["bank"],new AbortController().signal);
  expect(result.has("bank")).toBe(false);
});

it("retains verified empty rows and omits missing or unexpected terms", async () => {
  read.mockResolvedValueOnce({data:[{term:"unknown",candidates:[]},{term:"extra",candidates:[]}],error:null});
  const result = await readAssistantCollectionTerms("user","nl",["unknown","bank"],new AbortController().signal);
  expect([...result]).toEqual([["unknown",[]]]);
});
