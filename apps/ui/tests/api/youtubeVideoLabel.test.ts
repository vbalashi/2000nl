// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POST } from "@/app/api/training/youtube-labels/route";

const {authenticate, rpc} = vi.hoisted(() => ({authenticate:vi.fn(),rpc:vi.fn()}));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getAuthenticatedSupabase: authenticate, requirePlatformScope: () => null,
  jsonNoStore: (body:unknown,status=200) => Response.json(body,{status,headers:{"cache-control":"no-store"}}),
}));
const sourceId = (i:number) => "10000000-0000-4000-8000-" + String(i).padStart(12,"0");
const sources = Array.from({length:8},(_,i) => ({
  kind: "youtube_video", externalId: String(i).padStart(11,"0"), sourceId:sourceId(i),
}));
const request = (body:unknown) => new Request("https://example.test/api/training/youtube-labels", {method:"POST",body:JSON.stringify(body)});
const read = (items:unknown[]) => rpc.mockReturnValue({abortSignal:async()=>({data:items})});
const provider = vi.fn();
beforeEach(() => {
  authenticate.mockResolvedValue({principal:{authKind:"first_party",userId:crypto.randomUUID()},supabase:{rpc}});
  read(sources);
  vi.stubGlobal("fetch",provider);
});
afterEach(() => {vi.unstubAllGlobals(); vi.clearAllMocks();});

test("requires a first-party session and a bounded list of distinct internal IDs",async()=>{
  authenticate.mockResolvedValueOnce(new Response(null,{status:401}));
  expect((await POST(request([sourceId(0)]))).status).toBe(401);
  authenticate.mockResolvedValueOnce({principal:{authKind:"connected_client"}});
  expect((await POST(request([sourceId(0)]))).status).toBe(403);
  for (const body of [[],[sources[0].externalId],[sourceId(0),sourceId(0)],Array.from({length:9},(_,i)=>sourceId(i))])
    expect((await POST(request(body))).status).toBe(400);
  expect((await POST(request("x".repeat(1025)))).status).toBe(413);
  expect(rpc).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
});

test("only account-owned YouTube activity can initiate a fixed-host lookup and only plain metadata returns",async()=>{
  read([sources[0], {...sources[1],kind:"web"}, {...sources[2],externalId:"invalid"}]);
  provider.mockResolvedValueOnce(Response.json({
    title: "  First\nlesson ",author_name:" School ",author_url:"https://www.youtube.com/@school",html:"private",thumbnail_url:"private",
  }));
  const result=await POST(request([0,1,2,100].map(sourceId)));
  expect(rpc).toHaveBeenCalledWith("get_training_filter_sources",{p_user_id:(await authenticate.mock.results[0].value).principal.userId,p_limit:50});
  expect(provider).toHaveBeenCalledTimes(1);
  const [url, options] = provider.mock.calls[0];
  expect(url.origin + url.pathname).toBe("https://www.youtube.com/oembed");
  expect(url.searchParams.get("url")).toBe("https://www.youtube.com/watch?v=00000000000");
  expect(options).toMatchObject({redirect:"error",credentials:"omit",cache:"no-store"});
  expect(options.headers).toBeUndefined();
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(await result.json()).toEqual({[sourceId(0)]:{title:"First lesson",channel:"School",channelId:"@school"}});
});

test("provider failures, oversized and non-JSON responses are omitted without conflating channel display names",async()=>{
  provider.mockResolvedValueOnce(new Response("offline",{status:503}))
    .mockResolvedValueOnce(Response.json({title:"A",author_name:"B",other:"x".repeat(32768)}))
    .mockResolvedValueOnce(new Response("{}"))
    .mockResolvedValueOnce(Response.json({title:"C",author_name:"D",author_url:"https://example.test/@D"}));
  expect(await (await POST(request([0,1,2,3].map(sourceId)))).json()).toEqual({
    [sourceId(3)]:{title:"C",channel:"D",channelId:null},
  });
});

test("at most two parallel lookups per batch and no concurrent batches for the same account",async()=>{
  let finish!:()=>void;
  const gate=new Promise<void>(resolve=>{finish=resolve;});
  provider.mockImplementation(async()=>{await gate;return new Response(null,{status:404});});
  const first=POST(request([0,1,2].map(sourceId)));
  await vi.waitFor(()=>expect(provider).toHaveBeenCalledTimes(2));
  try {
    expect((await POST(request([sourceId(3)]))).status).toBe(429);
  } finally {finish();}
  expect(await (await first).json()).toEqual({});
  expect(provider).toHaveBeenCalledTimes(3);
});
