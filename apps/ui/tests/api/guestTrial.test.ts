// @vitest-environment node
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { GET, POST } from "@/app/api/guest/[slug]/route";
import { GET as readTopic, POST as claim } from "@/app/api/collections/[slug]/route";
import { admitTrial } from "@/lib/guest/trial";

const { policy, rpc, auth } = vi.hoisted(() => ({ policy: vi.fn(), rpc: vi.fn(), auth: vi.fn() }));
vi.mock("@/lib/accessPolicyServer", () => ({ getAccessPolicy: policy }));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getPlatformServiceSupabase: () => ({ supabase: { rpc } }),
  getAuthenticatedSupabase: auth,
  jsonNoStore: (data: unknown, status = 200) => NextResponse.json(data, {status, headers: {"Cache-Control":"no-store"}}),
}));
const context = { params: Promise.resolve({slug:"sample"}) };
function request(body?: object) {
  return new NextRequest("https://example.test/api/guest/sample", body ? {
    method:"POST", headers: {"content-type":"application/json", cookie:"nl_trial="+"a".repeat(64)},
    body:JSON.stringify(body),
  } : {});
}
beforeEach(() => {
  rpc.mockReset().mockResolvedValue({data:{completed:0}});
  policy.mockReset().mockResolvedValue({guestsEnabled:true});
  auth.mockReset().mockResolvedValue({principal:{userId:"learner",authKind:"first_party"}});
});
it("stops old tabs before guest RPC on closure and policy read failure", async () => {
  policy.mockResolvedValueOnce({guestsEnabled:false}).mockRejectedValueOnce(new Error());
  for (const response of [await GET(request(),context),await POST(request({}),context)]) {
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
  expect(rpc).not.toHaveBeenCalled();
});
it("keeps the opaque credential out of the response body and database", async () => {
  const result = await GET(request(),context);
  const token = result.cookies.get("nl_trial")!;
  expect(token).toMatchObject({httpOnly:true,secure:true,sameSite:"lax",path:"/api"});
  expect(token.value).toMatch(/^[a-f0-9]{64}$/);
  expect(await result.text()).not.toContain(token.value);
  expect(rpc.mock.calls[0][1].p_digest).not.toBe(token.value);
});
it.each([
  ["2026-12-24T10:00:00Z", "2026-12-25T04:00:00Z"],
  ["2026-12-25T03:59:59Z", "2026-12-25T04:00:00Z"],
  ["2026-12-25T04:00:00Z", "2026-12-26T04:00:00Z"],
])("keeps one guest identity until the daily reset from %s", async (now, reset) => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(now));
    const token = (await GET(request(), context)).cookies.get("nl_trial")!;
    expect(token.expires).toEqual(new Date(reset));
  } finally {
    vi.useRealTimers();
  }
});

it("does not accept arbitrary ratings or stale cards", async () => {
  expect((await POST(request({rating:5}),context)).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({data:{error:"stale_step"}});
  const result = await POST(request({rating:3,step:1,cardId:"00000000-0000-0000-0000-000000000000"}), context);
  expect(result.status).toBe(409);
});
it("binds claims to the first-party account independently of guest closure", async () => {
  policy.mockRejectedValue(new Error());
  await claim(request({user:"other"}),context);
  expect(policy).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledWith("resolve_trial_collection",expect.objectContaining({p_user:"learner",p_claim:true}));
  auth.mockResolvedValueOnce({principal:{authKind:"connected_client"}});
  expect((await claim(request({}),context)).status).toBe(403);
  expect(rpc).toHaveBeenCalledTimes(1);
});
it("passes the browser zone into the same RPC as a claim made before admission", async () => {
  const incoming = request({ timezone: "Pacific/Auckland" });
  incoming.headers.set("X-Guest-Timezone", "Europe/Amsterdam");
  const receipt = { saved: 2, skipped: 0 };
  rpc.mockResolvedValueOnce({ data: receipt });
  expect(await (await claim(incoming, context)).json()).toEqual(receipt);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("resolve_trial_collection_v2", {
    p_slug: "sample", p_user: "learner", p_claim: true,
    p_digest: expect.stringMatching(/^[a-f0-9]{64}$/), p_timezone: "Europe/Amsterdam",
  });
});
it("bounds bursts before policy lookup", () => {
  const req = request();
  for (let i=0;i<120;i++) expect(admitTrial(req,"burst")).toBe(true);
  expect(admitTrial(req,"burst")).toBe(false);
});

it.each([{ remaining: 19, limit: 20 }, null])("projects only the signed-in account allowance with guests closed (%j)", async allowance => {
  policy.mockResolvedValue({ guestsEnabled: false });
  const accountRpc = vi.fn().mockResolvedValue({ data: allowance });
  auth.mockResolvedValue({
    principal: { userId: "learner", authKind: "first_party" },
    supabase: { rpc: accountRpc },
  });
  const result = await readTopic(request(), context);
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual(allowance ? { completed: 0, allowance } : { completed: 0 });
  expect(accountRpc).toHaveBeenCalledWith("get_daily_exercise_allowance");
  expect(rpc).toHaveBeenCalledWith("resolve_trial_collection", expect.objectContaining({ p_user: "learner", p_claim: false }));
  expect(policy).not.toHaveBeenCalled();
});

it("guest games require an admitted trial and expose no question text in the day summary", async () => {
  const games = await import("@/app/api/guest/[slug]/games/route");
  expect((await games.GET(request(),context)).status).toBe(401);
  const summary = () => new NextRequest("https://example.test/api/guest/sample/games?summary=1",
    {headers:{cookie:"nl_trial="+"b".repeat(64)}});
  policy.mockResolvedValueOnce({guestsEnabled:false});
  expect((await games.GET(summary(),context)).status).toBe(401);
  expect((await games.POST(request({step:1,cardId:"invalid"}),context)).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({data:{questions:[{word:"bank"}], allowance:{remaining:3}}});
  expect(await (await games.GET(summary(),context)).json()).toEqual({allowance:{remaining:3}});
  const cardId = "586bb195-cfa7-4ea5-9657-bc11d725c46b";
  expect((await games.POST(request({step:3,cardId}),context)).status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith("guest_game",expect.objectContaining({p_card:cardId,p_step:3,p_slug:"sample"}));
});

it("lists active publications on demand, without preloading their words or allowing a stale catalog", async () => {
  const catalog = () => new NextRequest("https://example.test/api/guest/sample?catalog=1");
  const collections = [{slug: "market", title: "Market", started: 1, count: 3}];
  rpc.mockResolvedValueOnce({data:{slug:"sample",completed:1}})
    .mockResolvedValueOnce({data:{collections,words:[{word:"not part of the index"}]}});
  const result = await GET(catalog(), context);
  expect(await result.json()).toEqual({slug:"sample",completed:1,collections});
  expect(rpc.mock.calls[1]).toEqual(["guest_library",{p_slug:null,p_digest:rpc.mock.calls[0][1].p_digest}]);
  expect(result.headers.get("cache-control")).toBe("no-store");
  rpc.mockResolvedValueOnce({data:{completed:1}}).mockResolvedValueOnce({data:{error:"login_required"}});
  expect((await GET(catalog(),context)).status).toBe(401);
});

it("reading a collection requires a live guest session and never writes a training or game action", async () => {
  const { GET: read } = await import("@/app/api/guest/[slug]/library/route");
  const reader = () => new NextRequest("https://example.test/api/guest/sample/library", {
    headers: {cookie: "nl_trial="+"c".repeat(64)},
  });
  expect((await read(request(),context)).status).toBe(401);
  policy.mockResolvedValueOnce({guestsEnabled:false});
  expect((await read(reader(),context)).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
  const data = {collections:[{slug:"sample"}],words:[{word:"een",definition:"one",started:true,example:null}]};
  rpc.mockResolvedValueOnce({data});
  const result = await read(reader(),context);
  expect(await result.json()).toEqual(data);
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledExactlyOnceWith("guest_library", {p_slug:"sample",p_digest:expect.any(String)});
  rpc.mockResolvedValueOnce({data:{error:"not_found"}});
  expect((await read(reader(),context)).status).toBe(404);
  rpc.mockRejectedValueOnce(new Error());
  expect((await read(reader(),context)).status).toBe(401);
});

it("meters accepted usage for the verified learner before optional history import", async () => {
  const { meterGuestTrial } = await import("@/lib/guest/meterTrial");
  expect(await meterGuestTrial(request())).toBeUndefined();
  expect(auth).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({data:{metered:true}});
  expect(await meterGuestTrial(request({userId:"wrong"}))).toBeUndefined();
  expect(rpc).toHaveBeenCalledExactlyOnceWith("guest_meter_trial", {
    p_user:"learner", p_digest:expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  auth.mockResolvedValueOnce({principal:{userId:"learner",authKind:"connected"}});
  expect(await meterGuestTrial(request({}))).toMatchObject({ status: 403 });
  expect(rpc).toHaveBeenCalledTimes(1);
  rpc.mockResolvedValueOnce({error:{}});
  expect(await meterGuestTrial(request({}))).toMatchObject({ status: 503 });
});

it("sends the browser zone at admission without a translation choice", async ({ onTestFinished }) => {
  const { requestAdmission } = await import("@/lib/admission/client");
  const { meterGuestTrial } = await import("@/lib/guest/meterTrial");
  const options = Intl.DateTimeFormat().resolvedOptions();
  const resolvedOptions = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
    .mockReturnValue({ ...options, timeZone: "Europe/Amsterdam" });
  const fetcher = vi.fn().mockResolvedValue(Response.json({ enabled: false, status: "approved" }));
  vi.stubGlobal("fetch", fetcher);
  onTestFinished(() => { resolvedOptions.mockRestore(); vi.unstubAllGlobals(); });
  await requestAdmission("token");
  expect(fetcher).toHaveBeenCalledExactlyOnceWith("/api/admission", {
    method: "POST", headers: expect.any(Headers), cache: "no-store",
  });
  const headers = fetcher.mock.calls[0][1].headers as Headers;
  expect(headers.get("X-Guest-Collection")).toBeNull();
  expect(headers.get("X-Guest-Translation")).toBeNull();
  const incoming = request({});
  incoming.headers.set("X-Guest-Timezone", headers.get("X-Guest-Timezone")!);
  rpc.mockResolvedValueOnce({ data: { metered: true } });
  expect(await meterGuestTrial(incoming)).toBeUndefined();
  expect(rpc).toHaveBeenCalledExactlyOnceWith("guest_meter_trial_v2", {
    p_user: "learner", p_digest: expect.stringMatching(/^[a-f0-9]{64}$/), p_timezone: "Europe/Amsterdam",
  });
});

it("uses legacy metering when the optional zone header is malformed", async () => {
  const { meterGuestTrial } = await import("@/lib/guest/meterTrial");
  const incoming = request({});
  incoming.headers.set("X-Guest-Timezone", "Europe/Amsterdam,UTC");
  rpc.mockResolvedValueOnce({ data: { metered: true } });
  expect(await meterGuestTrial(incoming)).toBeUndefined();
  expect(rpc).toHaveBeenCalledExactlyOnceWith("guest_meter_trial", {
    p_user: "learner", p_digest: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
});

it("adopts a confirmed language only for the owner of the metered trial", async () => {
  const { meterGuestTrial } = await import("@/lib/guest/meterTrial");
  const incoming = request({});
  incoming.headers.set("X-Guest-Collection", "market");
  incoming.headers.set("X-Guest-Translation", "ru");
  rpc.mockResolvedValueOnce({data:{metered:false}});
  await meterGuestTrial(incoming);
  expect(rpc).toHaveBeenCalledTimes(1);
  rpc.mockResolvedValueOnce({data:{metered:true}}).mockResolvedValueOnce({data:{adopted:true}});
  expect(await meterGuestTrial(incoming)).toEqual({ translationAdopted: true });
  expect(rpc).toHaveBeenLastCalledWith("guest_adopt_translation", {
    p_user:"learner", p_digest:rpc.mock.calls[0][1].p_digest, p_language:"ru", p_slug:"market",
  });
});

it("exchanges a retired cookie on same-origin logout without revealing either credential", async ({ onTestFinished }) => {
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "local-test-key");
  onTestFinished(() => { vi.unstubAllEnvs(); });
  const { POST: restart } = await import("@/app/api/guest/session/restart/route");
  const incoming = request({});
  expect((await restart(incoming)).status).toBe(403);
  incoming.headers.set("x-guest-action", "sign-out");
  incoming.headers.set("sec-fetch-site", "same-origin");
  rpc.mockResolvedValueOnce({data:{restarted:true,expiresAt:new Date(Date.now()+60_000).toISOString()}});
  const response = await restart(incoming);
  const cookie = response.cookies.get("nl_trial")!;
  expect(cookie).toMatchObject({httpOnly:true,secure:true,sameSite:"lax",path:"/api"});
  expect(cookie.value).not.toBe("a".repeat(64));
  expect(JSON.stringify(rpc.mock.calls)).not.toContain(cookie.value);
  expect(await response.json()).toEqual({});
  // Simulate losing the response after the database committed the rotation.
  rpc.mockResolvedValueOnce({data:{restarted:true,expiresAt:new Date(Date.now()+60_000).toISOString()}});
  expect((await restart(incoming)).cookies.get("nl_trial")?.value).toBe(cookie.value);
  expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  rpc.mockResolvedValueOnce({data:{restarted:false}});
  expect((await restart(incoming)).cookies.get("nl_trial")).toBeUndefined();
});

it("resolves editorial links after sign-in only through the learner's curated catalog", async () => {
  const preview = {slug:"sample", listId:"list", title:"Sample", language:"nl", level:"A2", count:9};
  const previews = await import("@/lib/previewServer");
  const catalog = vi.spyOn(previews, "readCollectionPreviews").mockResolvedValue([{...preview,version:"v1",subtitle:"Sample"}]);
  const available = {id:"list",list_type:"curated",language_code:"nl",word_list_items:[{available_count:7}]};
  const account = vi.fn().mockResolvedValueOnce({data:[available]}).mockResolvedValueOnce({data:{remaining:12}});
  auth.mockResolvedValue({principal:{userId:"learner",authKind:"first_party"},supabase:{rpc:account}});
  rpc.mockResolvedValue({data:{error:"not_found"}});
  try {
    const response = await readTopic(request(),context);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({slug:"sample",collectionId:"list",title:"Sample",language:"nl",level:"A2",
      count:7,examples:[],completed:0,gameCompleted:0,allowance:{remaining:12}});
    expect(account).toHaveBeenCalledWith("get_available_word_lists",{p_user_id:"learner",p_language_code:"nl",p_list_type:"curated"});
    for (const rows of [[],[{...available,id:"other"}],[{...available,list_type:"user"}],
      [{...available,language_code:"de"}],[{...available,word_list_items:[{available_count:0}]}]]) {
      account.mockResolvedValueOnce({data:rows});
      expect((await readTopic(request(),context)).status).toBe(404);
    }
    account.mockResolvedValueOnce({error:{message:"offline"}});
    expect((await readTopic(request(),context)).status).toBe(503);
    account.mockClear();
    expect((await claim(request({}),context)).status).toBe(404);
    catalog.mockResolvedValue([]);
    expect((await readTopic(request(),context)).status).toBe(404);
    expect(account).not.toHaveBeenCalled();
  } finally { catalog.mockRestore(); }
});

it.each([
  { offset: 1_000, metered: true, offer: true },
  { offset: -1_000, metered: true, offer: false },
  { offset: 1_000, metered: false, offer: false },
])("only offers an introduction to an account created during a metered guest visit ($offset, $metered)", async ({ offset, metered, offer }) => {
  vi.stubEnv("ADMISSION_REQUIRED", "false");
  onTestFinished(() => { vi.unstubAllEnvs(); });
  const { POST: admit } = await import("@/app/api/admission/route");
  const started = Date.now() - 10_000;
  const incoming = request({});
  incoming.headers.set("X-Guest-Opened", String(started));
  auth.mockResolvedValueOnce({
    principal: { userId: "learner", authKind: "first_party" },
    user: { created_at: new Date(started + offset).toISOString() },
  });
  rpc.mockResolvedValueOnce({ data: { metered } });
  const result = await admit(incoming);
  expect(await result.json()).toEqual({
    enabled: false, status: "approved", mode: "open",
    ...(offer && { guestRegistration: { translationAdopted: false } }),
  });
});
