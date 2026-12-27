// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getAuthenticatedSupabase, resetPlatformAuthCacheForTests } from "@/lib/platform/serverSupabase";

// Exercise the real Supabase client, including PostgREST's resolved error response.
const request = () => new Request("http://127.0.0.1/api/training/setups", {
  headers: { authorization: "Bearer session-availability-fixture" },
});
let sessionResponse: () => Response;
const paths: string[] = [];

beforeEach(() => {
  resetPlatformAuthCacheForTests();
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("SUPABASE_ANON_KEY", "anon-fixture");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-fixture");
  vi.stubEnv("PLATFORM_AUTH_CACHE_IN_TESTS", "1");
  vi.stubEnv("ADMISSION_REQUIRED", "false");
  paths.length = 0;
  sessionResponse = () => Response.json(true);
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    paths.push(path);
    if (path === "/auth/v1/user") return Response.json({ id: "fixture-user" });
    if (path === "/rest/v1/rpc/check_first_party_session_v1") return sessionResponse();
    throw new Error("Unexpected request");
  });
});

afterEach(() => {
  resetPlatformAuthCacheForTests();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function denial(status: number, error: string) {
  const result = await getAuthenticatedSupabase(request());
  expect(result).toBeInstanceOf(Response);
  expect((result as Response).status).toBe(status);
  expect(await (result as Response).json()).toEqual({ error });
}

test("a gateway failure denies access without requesting another sign-in", async () => {
  sessionResponse = () => new Response("Bad Gateway", { status: 502 });
  await denial(503, "session_authorization_unavailable");
  expect(paths).toEqual(["/auth/v1/user", "/rest/v1/rpc/check_first_party_session_v1"]);
  sessionResponse = () => Response.json(true);
  expect(await getAuthenticatedSupabase(request())).not.toBeInstanceOf(Response);
  expect(paths.filter(path => path === "/auth/v1/user")).toHaveLength(2);
});

test("cached identity still requires a successful live session check", async () => {
  expect(await getAuthenticatedSupabase(request())).not.toBeInstanceOf(Response);
  sessionResponse = () => { throw new TypeError("fetch failed"); };
  await denial(503, "session_authorization_unavailable");
  sessionResponse = () => Response.json(false);
  await denial(401, "session_reauthentication_required");
  expect(paths.filter(path => path === "/auth/v1/user")).toHaveLength(1);
});

test("a rejected session check still requires authentication", async () => {
  sessionResponse = () => Response.json({ message: "unauthorized" }, { status: 401 });
  await denial(401, "session_reauthentication_required");
});
