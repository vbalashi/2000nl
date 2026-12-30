import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";
import type { WordPage } from "@/components/words/types";
import { GET } from "@/app/api/training/word-progress/route";

const { auth, rpc, previews } = vi.hoisted(() => ({ auth: vi.fn(), rpc: vi.fn(), previews: vi.fn() }));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getAuthenticatedSupabase: auth,
  jsonNoStore: (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } }),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/previewServer", () => ({ readPreviews: previews }));

const id = (n: number) => "10000000-0000-4000-8000-" + n.toString().padStart(12, "0");
const a = id(1), b = id(2), km = id(3), own = id(4), hidden = id(5);
const cover = (listId: string, level: string, title: string) => ({
  listId, language: "nl", title, subtitle: "Тема " + level, level, count: 99, cards: [{ word: "secret" }],
});
const covers = [cover(a, "A1", "Alpha"), cover(b, "A2", "Beta"), cover(km, "KNM", "Gamma"), cover(hidden, "B2", "Hidden")];
const row = (n: number, lists: string[], direct: number, reverse: number) => ({
  id: id(n), direct, reverse, lists,
  personalLists: lists.includes(own) ? [{ id: own, name: "Mine" }] : [],
});
const rows = [
  row(11, [a, b, own], 3, 2), row(12, [a], 1, 3), row(13, [b, km], 2, 2),
  row(14, [own], 3, 3), row(15, [km], 0, 0),
];
const query = (params = "language=nl") => GET(new NextRequest("http://localhost/api/training/word-progress?locale=ru&" + params));
const map = async (suffix = ""): Promise<WordPage> => {
  const response = await query("language=nl&view=map" + suffix);
  expect(response.status).toBe(200);
  return response.json();
};

const levels = vi.fn();
const languageFilter = vi.fn();
const from = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  levels.mockResolvedValue({ data: [], error: null });
  languageFilter.mockReturnValue({ in: levels });
  from.mockReturnValue({ select: () => ({ eq: languageFilter }) });
  auth.mockResolvedValue({ supabase: { rpc, from }, principal: { authKind: "first_party" } });
  rpc.mockResolvedValue({ data: rows, error: null });
  previews.mockResolvedValue(covers);
});

test("rejects other principals before catalog or progress reads", async () => {
  auth.mockResolvedValueOnce(Response.json({}, { status: 401 }));
  expect((await query()).status).toBe(401);
  auth.mockResolvedValueOnce({ principal: { authKind: "connected_client" } });
  expect((await query()).status).toBe(403);
  expect(previews).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

test("rejects duplicate or malformed scope and caller-controlled identities or lists", async () => {
  for (const fields of ["", "language=Dutch", "language=nl&language=de", "language=nl&userId=x", "language=nl&lists=" + a,
    "language=nl&view=extra", "language=nl&entry=x", "language=nl&topic=x&view=map", "language=nl&goal=x&goal=y"]) {
    expect((await query(fields)).status).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
});

test("home reads no text or cards and returns only a private summary using authorized rows", async () => {
  const response = await query();
  expect(from).not.toHaveBeenCalled();
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    goal: { key: "uA1", label: "Уровень A1", section: "По программе", known: 1, total: 2 },
    version: expect.any(String),
  });
  expect(rpc).toHaveBeenCalledExactlyOnceWith("get_word_progress_v1", {
    p_language_code: "nl", p_list_ids: [a, b, km, hidden], p_entry_id: null, p_topic_id: null,
  });
});

test("cumulative, separate, KNM, personal and combined goals count entries once and hide inaccessible topics", async () => {
  const page = await map("&goal=uA2");
  expect(page.goal).toMatchObject({ key: "uA2", known: 2, total: 3 });
  expect(page.topics).toEqual([
    { id: a, title: "Alpha", subtitle: "Тема A1", personal: false, known: 1, total: 2 },
    { id: b, title: "Beta", subtitle: "Тема A2", personal: false, known: 2, total: 2 },
  ]);
  expect(page.goals.map(({ key, known, total }) => [key, known, total])).toEqual([
    ["uA1", 1, 2], ["uA2", 2, 3], ["knm", 1, 2], ["all", 2, 4], ["A2", 2, 2],
    ["personal", 2, 2], ["combined", 3, 5],
  ]);
  expect(page.points).toEqual(rows.slice(0, 3).map(({ id, direct, reverse }) => ({ id, direct, reverse })));
  expect(JSON.stringify(page)).not.toMatch(/secret|Hidden|Mine/);
  expect((await map("&goal=personal")).topics).toEqual([{ id: own, title: "Mine", personal: true, known: 2, total: 2 }]);
  expect((await map("&goal=stale")).goal.key).toBe("uA1");
});

test("map levels preserve topic order and count unique authorized meanings inside the chosen goal", async () => {
  const secondA1 = id(6);
  const c2 = id(7);
  previews.mockResolvedValue([
    cover(km, "KNM", "Gamma"),
    cover(c2, "C2", "Advanced"),
    cover(secondA1, "A1", "Another"),
    ...covers.filter(item => item.listId !== km),
  ]);
  rpc.mockResolvedValue({ data: [
    row(11, [a, b, own, secondA1], 3, 2),
    ...rows.slice(1),
    row(16, [secondA1, c2], 1, 2),
  ] });

  const a1 = { key: "A1", label: "A1", known: 1, total: 3, topicIds: [secondA1, a] };
  const a2 = { key: "A2", label: "A2", known: 2, total: 2, topicIds: [b] };
  const advanced = { key: "C2", label: "C2", known: 0, total: 1, topicIds: [c2] };
  const knm = { key: "KNM", label: "KNM", known: 1, total: 2, topicIds: [km] };
  const personal = { key: "personal", label: "Мои коллекции", known: 2, total: 2, topicIds: [own] };
  expect((await map("&goal=uA1")).levels).toEqual([a1]);
  expect((await map("&goal=uA2")).levels).toEqual([a1, a2]);
  expect((await map("&goal=A2")).levels).toEqual([a2]);
  expect((await map("&goal=knm")).levels).toEqual([knm]);
  expect((await map("&goal=personal")).levels).toEqual([personal]);

  const all = await map("&goal=all");
  expect(all.levels).toEqual([a1, a2, advanced, knm]);
  expect(all.goal).toMatchObject({ known: 2, total: 5 });
  const combined = await map("&goal=combined");
  expect(combined.levels).toEqual([a1, a2, advanced, knm, personal]);
  expect(combined.goal).toMatchObject({ known: 3, total: 6 });
});

test("detail of a single theme uses its ranked rows and lists all allowed intersections outside that goal", async () => {
  const data = rows.slice().reverse().map(item => item.lists.includes(a)
    ? { ...item, word: "test", definition: item.id, internal: "hidden" } : item);
  rpc.mockResolvedValue({ data });
  const result = await map("&goal=uA1&topic=" + a);
  expect(rpc).toHaveBeenCalledWith("get_word_progress_v1", expect.objectContaining({ p_topic_id: a, p_entry_id: null }));
  expect(result.topic?.title).toBe("Alpha");
  expect(result.points.map(p => p.id)).toEqual([id(12), id(11)]);
  expect(result.entries).toEqual([
    { ...result.points[0], word: "test", definition: id(12), topics: [{ id: a, title: "Alpha" }] },
    { ...result.points[1], word: "test", definition: id(11), topics: [{ id: a, title: "Alpha" }, { id: b, title: "Beta" }], collections: ["Mine"] },
  ]);
  expect((await query("language=nl&view=map&goal=A2&topic=" + a)).status).toBe(404);
  expect((await query("language=nl&view=map&topic=" + hidden)).status).toBe(404);
});

test("a star reads only its exact accessible entry and never treats unrelated rows as a match", async () => {
  const row = { ...rows[0], word: "test", definition: "example", internal: "hidden" };
  rpc.mockResolvedValue({ data: [row] });
  const result = await query("language=nl&entry=" + row.id);
  expect(rpc).toHaveBeenCalledWith("get_word_progress_v1", expect.objectContaining({ p_entry_id: row.id }));
  expect(await result.json()).toEqual({
    id: row.id, direct: 3, reverse: 2, word: "test", definition: "example", topics: [{ id: a, title: "Alpha" }, { id: b, title: "Beta" }], collections: ["Mine"],
  });
  expect((await query("language=nl&entry=" + id(12))).status).toBe(404);
  expect((await query("language=nl&entry=" + row.id + "&topic=" + km)).status).toBe(404);
  rpc.mockResolvedValue({ data: [] });
  expect((await query("language=nl&entry=" + row.id)).status).toBe(404);
});

test("stable comparison ignores grades, reordering and unrelated lists but detects same-size membership changes", async () => {
  const original = await map();
  rpc.mockResolvedValue({ data: [row(12, [a], 3, 3), rows[0], row(22, [b], 0, 0)] });
  const reviewed = await map();
  expect(reviewed.goal.known).toBe(2);
  expect(reviewed.version).toBe(original.version);
  rpc.mockResolvedValue({ data: [row(12, [a], 3, 3), row(23, [a], 3, 2)] });
  expect((await map()).version).not.toBe(original.version);
});

test("limits the catalog by language and supports a personal-only account", async () => {
  rpc.mockResolvedValue({ data: [row(14, [own], 0, 0)] });
  const response = await query("language=de&view=map&goal=uA1");
  expect(rpc).toHaveBeenCalledWith("get_word_progress_v1", expect.objectContaining({ p_language_code: "de", p_list_ids: [] }));
  const page = await response.json();
  expect(page.goal).toMatchObject({ key: "personal", known: 0, total: 1 });
  expect(page.levels).toEqual([{ key: "personal", label: "Мои коллекции", known: 0, total: 1, topicIds: [own] }]);
});

test("empty catalog differs from an unavailable read or an unauthorized detail", async () => {
  previews.mockResolvedValueOnce([]);
  rpc.mockResolvedValueOnce({ data: [row(14, [own], 0, 0)] });
  const personal = await query();
  expect(personal.status).toBe(200);
  expect((await personal.json()).goal.key).toBe("personal");
  expect(rpc).toHaveBeenLastCalledWith("get_word_progress_v1", expect.objectContaining({ p_list_ids: [] }));
  rpc.mockResolvedValue({ data: [] });
  const empty = await query();
  expect(empty.status).toBe(204);
  expect(empty.headers.get("cache-control")).toBe("no-store");
  expect((await query("language=nl&view=map&topic=" + a)).status).toBe(404);
  rpc.mockResolvedValueOnce({ error: { message: "private" } });
  rpc.mockRejectedValueOnce(new Error("network"));
  for (let i = 0; i < 2; i++) {
    const failed = await query();
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ error: "word_progress_unavailable" });
  }
});

test("invalid directions, missing text or inconsistent membership never silently produce a zero score", async () => {
  for (const data of [null, {}, [row(1, [a], 1, 4)], [row(1, [id(6)], 3, 3)], [rows[0], rows[0]],
    [row(1, [], 0, 0)], [{ ...rows[0], personalLists: [] }], [{ ...rows[0], personalLists: [{ id: a, name: "fake" }] }]]) {
    rpc.mockResolvedValueOnce({ data });
    expect((await query()).status).toBe(503);
  }
  expect((await query("language=nl&view=map&topic=" + a)).status).toBe(503);
});

test("neither direction alone earns a star and duplicate list links do not inflate any score", async () => {
  for (const direct of [0, 1, 2, 3]) {
    for (const reverse of [0, 1, 2, 3]) {
      rpc.mockResolvedValue({ data: [row(100, [a, a, b, own], direct, reverse)] });
      const page = await map("&goal=combined");
      const expected = { known: Number(direct >= 2 && reverse >= 2), total: 1 };
      expect(page.goal).toMatchObject(expected);
      expect(page.topics).toHaveLength(3);
      for (const topic of page.topics) expect(topic).toMatchObject(expected);
      expect(page.points).toHaveLength(1);
    }
  }
});

test("adding a previously known meaning to a personal list keeps the editorial result comparable", async () => {
  rpc.mockResolvedValue({ data: [row(12, [a], 3, 3), row(13, [own], 0, 0)] });
  const original = await map();
  rpc.mockResolvedValue({ data: [row(12, [a, own], 3, 3), row(13, [own], 0, 0)] });
  const changed = await map();
  expect(changed.version).toBe(original.version);
  expect(changed.goal).toEqual(original.goal);
  expect(changed.goals.find(g => g.key === "personal")).toMatchObject({ known: 1, total: 2 });
  expect(changed.goals.find(g => g.key === "combined")).toMatchObject({ known: 1, total: 2 });
});

test("links to a topic without a goal resolve its first available goal, preserving explicit boundaries", async () => {
  const data = rows.map(item => ({ ...item, word: "test", definition: item.id }));
  rpc.mockResolvedValue({ data });
  for (const [topic, key] of [[a, "uA1"], [b, "uA2"], [km, "knm"], [own, "personal"]]) {
    const page = await map("&topic=" + topic);
    expect(page.goal.key).toBe(key);
    expect(page.topic?.id).toBe(topic);
  }
  expect((await query("language=nl&view=map&goal=uA1&topic=" + b)).status).toBe(404);
  expect((await query("language=nl&view=map&topic=" + hidden)).status).toBe(404);
});

test("only attaches private art to the requested authorized meaning, falling back on missing assets", async () => {
  const root = await mkdtemp(join(tmpdir(), "word-map-"));
  vi.stubEnv("WORD_MAP_ART_DIR", root);
  try {
    const dir = join(root, "word-map");
    await mkdir(dir);
    const contour = [[10, 10, 50, 90, 90, 10]];
    const image = Buffer.from("RIFF0000WEBP");
    await writeFile(join(dir, "contours.json"), JSON.stringify({ example: contour }));
    await writeFile(join(dir, "credits.json"), JSON.stringify({ [id(11)]: null, [id(12)]: null }));
    await writeFile(join(dir, id(11) + ".webp"), image);
    await writeFile(join(dir, id(12) + ".webp"), image);
    previews.mockResolvedValue([{ ...covers[0], key: "example" }]);
    rpc.mockResolvedValue({ data: [{ ...row(11, [a], 1, 0), word: "term", definition: "meaning" }] });

    const overview = await map();
    expect(overview).not.toHaveProperty("contour");
    expect(JSON.stringify(overview)).not.toContain("illustration");
    const topic = await map("&topic=" + a);
    expect(topic.contour).toEqual(contour);
    expect(topic.entries?.[0]).toHaveProperty("hasIllustration", true);
    expect(topic.entries?.[0]).not.toHaveProperty("illustration");
    const detail = await query("language=nl&entry=" + id(11));
    expect(detail.headers.get("cache-control")).toBe("no-store");
    expect((await detail.json()).illustration).toBe("data:image/webp;base64," + image.toString("base64"));
    expect((await query("language=nl&entry=" + id(12))).status).toBe(404);

    await writeFile(join(dir, "contours.json"), '{"example":[[-1,0,20]]}');
    await rm(join(dir, id(11) + ".webp"));
    expect((await map("&topic=" + a)).contour).toBeUndefined();
    const text = await (await query("language=nl&entry=" + id(11))).json();
    expect(text.word).toBe("term");
    expect(text).not.toHaveProperty("illustration");
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});

const historyQuery = "language=nl&view=history&entry=" + id(11);
const historyEntry = { ...rows[0], word: "term", definition: "example" };
const reviewed = "2026-04-04T10:00:00Z";
const planned = "2026-04-12T10:00:00Z";
const direction = {
  stateRevision: "1", knownMarkId: null, knownMarkRevision: null, knownMarkedAt: null, phase: "reviewing",
  presentations: 3, gradedAttempts: 2, lastGrade: 3, lastReviewedAt: reviewed, nextReviewAt: planned,
  stability: 4, difficulty: 4,
};
function mockHistory(reviews: unknown[], snapshotOverrides = {}) {
  const snapshot = {
    entryId: id(11), headword: "term", revision: "a".repeat(64), exclusionId: null,
    directions: [
      { ...direction, cardTypeId: "word-to-definition" },
      { ...direction, cardTypeId: "definition-to-word", knownMarkId: id(17),
        knownMarkRevision: "2", knownMarkedAt: "2026-04-05T10:00:00Z" },
    ],
    ...snapshotOverrides,
  };
  const chain = (data: unknown[]) => ({
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data, error: null }),
  });
  const log = chain(reviews);
  const actions = chain([{ created_at: "2026-04-03T10:00:00Z" }]);
  const from = vi.fn((name: string) => name === "user_review_log" ? log : actions);
  auth.mockResolvedValue({ supabase: { rpc, from }, principal: { authKind: "first_party", userId: id(42) } });
  rpc.mockResolvedValueOnce({ data: [historyEntry], error: null }).mockResolvedValueOnce({ data: snapshot, error: null });
  return { log, actions, from };
}

test("history needs an accessible matching meaning before reading any activity", async () => {
  expect((await query("language=nl&view=history")).status).toBe(400);
  const { from } = mockHistory([]);
  expect((await query(historyQuery + "&topic=" + km)).status).toBe(404);
  expect(from).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledTimes(1);
});

test("scopes history to the signed-in learner and exact entry, keeping marks distinct from grades", async () => {
  const { log, actions } = mockHistory([{ reviewed_at: reviewed, mode: "word-to-definition", grade: 3, raw: "private" }]);
  const response = await query(historyQuery);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(log.eq).toHaveBeenCalledWith("user_id", id(42));
  expect(actions.eq).toHaveBeenCalledWith("user_id", id(42));
  expect(log.eq).toHaveBeenCalledWith("word_id", id(11));
  expect(actions.eq).toHaveBeenCalledWith("entry_id", id(11));
  expect(log.in).toHaveBeenCalledWith("mode", ["word-to-definition", "definition-to-word"]);
  expect(log.limit).toHaveBeenCalledWith(6);
  expect(await response.json()).toEqual({
    id: id(11), next: { direct: planned }, more: false,
    events: [
      { at: "2026-04-05T10:00:00Z", direction: "reverse" },
      { at: reviewed, direction: "direct", grade: 3 },
      { at: "2026-04-03T10:00:00Z" },
    ],
  });
});

test("caps the merged timeline and never promises a review for an excluded entry", async () => {
  mockHistory(Array.from({ length: 6 }, () => ({ reviewed_at: reviewed, mode: "definition-to-word", grade: 2 })),
    { exclusionId: id(55) });
  const result = await (await query(historyQuery)).json();
  expect(result.next).toEqual({});
  expect(result.more).toBe(true);
  expect(result.events).toHaveLength(5);
});

test("rejects a mismatched schedule or malformed history rather than showing empty progress", async () => {
  mockHistory([], { entryId: id(13) });
  expect((await query(historyQuery)).status).toBe(503);
  mockHistory([{ reviewed_at: reviewed, mode: "word-to-definition", grade: 0 }]);
  expect((await query(historyQuery)).status).toBe(503);
});

test("coverage counts started meanings once within the selected topic without reading details", async () => {
  rpc.mockResolvedValue({data:[
    row(21, [a, a, b], 1, 0), row(22, [a, own], 1, 1),
    row(23, [a], 0, 3), row(24, [a], 2, 3), row(25, [a], 0, 0),
    row(26, [b], 3, 3),
  ]});
  const response = await query("language=nl&view=coverage&topic=" + a);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({id:a, started:4, known:1, total:5});
  expect(rpc).toHaveBeenCalledWith("get_word_progress_v1", expect.objectContaining({p_topic_id:null, p_entry_id:null}));
  expect(await (await query("language=nl&view=coverage&topic=" + own)).json()).toEqual({id:own, started:1, known:0, total:1});
  expect((await query("language=nl&view=coverage&topic=" + hidden)).status).toBe(404);
});

test("invalid or mixed coverage requests cannot fall back to a general goal", async () => {
  for (const suffix of ["", "&topic=bad", "&topic="+a+"&entry="+id(11), "&topic="+a+"&goal=all"]) {
    expect((await query("language=nl&view=coverage" + suffix)).status).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
});

test("topic outlines and color covers use the same public preview, never a translated title or list order", async () => {
  previews.mockResolvedValue([{...covers[0],slug:"dilum-nl-cafe", version:"v1"}, ...covers.slice(1)]);
  const topic = {id:a, slug:"dilum-nl-cafe", thumbnail:"/api/preview/art?slug=dilum-nl-cafe&v=v1"};
  expect((await map()).topics[0]).toMatchObject(topic);
  rpc.mockResolvedValue({data:[{...rows[0],word:"test",definition:"test"}],error:null});
  const detail = await map("&topic=" + a);
  expect(detail.topic).toMatchObject(topic);
  expect(detail.entries?.[0].topics[0]).toMatchObject(topic);
});

test("the session gain is first-party, scoped only to a single run, and has no catalog fallback", async () => {
  const request = (suffix = "") => GET(new NextRequest("http://localhost/api/training/word-progress?session=" + a + suffix));
  for (const suffix of ["&session="+b, "&language=nl", "&owner="+b, "x"]) expect((await request(suffix)).status).toBe(400);
  auth.mockResolvedValueOnce({principal:{authKind:"connected_client"}});
  expect((await request()).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
  for (const count of [3,0,null]) {
    rpc.mockResolvedValueOnce({data:count,error:null});
    const result = await request();
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({sessionId:a, newMeanings:count});
  }
  expect(rpc).toHaveBeenLastCalledWith("get_training_session_new_meanings_v1", {p_session_id:a});
  for (const data of [-1, 0.1, {}, "3"]) {
    rpc.mockResolvedValueOnce({data,error:null});
    expect((await request()).status).toBe(503);
  }
  rpc.mockResolvedValueOnce({error:{message:"private"}});
  expect((await request()).status).toBe(503);
  expect(previews).not.toHaveBeenCalled();
});

test.each(["de", "en"])("uses only authorized %s levels without creating a public preview", async language => {
  levels.mockResolvedValueOnce({ data: [
    { id: hidden, slug: `dilum-${language}-level-c2`, name: "Restricted" },
    { id: a, slug: `dilum-${language}-level-a1`, name: "Vocabulary" },
  ] });
  rpc.mockResolvedValueOnce({ data: [row(11, [a], 3, 3)] });
  const result = await query(`language=${language}&view=map&goal=all`);
  expect(languageFilter).toHaveBeenCalledWith("language_code", language);
  expect(levels).toHaveBeenCalledWith("slug", ["a1","a2","b1","b2","c1","c2"].map(l => `dilum-${language}-level-${l}`));
  expect(rpc).toHaveBeenCalledWith("get_word_progress_v1", expect.objectContaining({ p_list_ids: [a, hidden] }));
  expect((await result.json()).topics).toEqual([
    { id: a, title: "Vocabulary", subtitle: "A1", personal: false, known: 1, total: 1 },
  ]);
});

test("does not report missing progress when the level catalog is unavailable", async () => {
  levels.mockResolvedValueOnce({ data: null, error: { message: "private" } });
  const result = await query("language=de");
  expect(result.status).toBe(503);
  expect(await result.json()).toEqual({ error: "word_progress_unavailable" });
  expect(rpc).not.toHaveBeenCalled();
});
