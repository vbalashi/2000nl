/** @vitest-environment node */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/library/card-assistant/route";
import { subtitleImport } from "@/app/api/library/card-assistant/subtitleImport";
import { assistantSubtitleQuestionLimit, looksLikeSubtitles } from "@/lib/platform/subtitleImportLimits";

const { fetchHtml, lookup } = vi.hoisted(() => ({ fetchHtml: vi.fn(), lookup: vi.fn() }));
vi.mock("@/app/api/library/card-assistant/fetchArticleHtml", () => ({ fetchArticleHtml: fetchHtml }));
vi.mock("@/lib/platform/assistantAccess", () => ({ withAssistantAllowance: (_request: Request, _kind: string, work: Function) => work({ principal: { userId: "test" }, user: { id: "test" } }) }));
vi.mock("@/lib/platform/serverSupabase", () => ({ getPlatformServiceSupabase: lookup, jsonNoStore: (value: unknown, status = 200) => Response.json(value, { status }) }));
const post = (question: string) => POST(new NextRequest("http://localhost/api/library/card-assistant", {
  method: "POST", body: JSON.stringify({
    surface: "global", intent: "global-request", languageCode: "nl", interfaceLanguage: "en", word: "bank", definition: "meubel",
    screenContext: { entryId: "seat", cardSide: "front" }, question,
  })
}));
const vtt = [
  "\uFEFFWEBVTT", "Title: Naar de markt", "Source: YouTube", "", "NOTE https://example.org/a", "geen notitiewoord", "", "STYLE", "::cue {color: red}", "", "REGION", "id: gebied", "", "caption-id",
  "00:00.100 --> 00:01.221 align:start", "<v Anna><c.yellow><i>De kat</i> <00:00.150>zit</c>", "op de bank", "", "volgende-id", "00:01.222 --> 00:03.140",
  "<v Boris>De vogel vliegt</v><v Eva>Ik ben 18 jaar.</v>", "",
].join("\r\n");
const srt = ["1", "0:00:00,01 --> 0:00:02,9", "- ANNA: Een stoel", "in het huis", "- BORIS: Een tafel &amp; een bank", "", "2", "00:00:03,000-->00:00:04,992", "{\\an8}<font color='red'>De klok</font> tikt. [muziek]"].join("\n");

beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("OPENAI_API_KEY", "synthetic"); vi.stubEnv("AZURE_OPENAI_API_KEY", "");
  vi.stubEnv("TRANSLATION_PROMPTS_JSON", JSON.stringify({ "personal_card_search_v1.txt": "Return JSON." }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("imports only cue speech and retains separate examples from a marked WebVTT source", async () => {
  const words = ["kat", "vogel", "jaar", "bank De vogel", "vliegt Ik", "caption-id", "YouTube", "gebied", "Anna", "notitiewoord", "titel", "NOTE", "align", "red", "yellow"];
  const provider = vi.fn().mockResolvedValue(Response.json({
    choices: [{
      message: {
        content: JSON.stringify({
          delegate: false, candidates: words.map(word => ({ word, definition: "Een betekenis." })),
        })
      }
    }]
  }));
  vi.stubGlobal("fetch", provider);
  const response = await post(vtt);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    importSource: { kind: "subtitles", title: "Naar de markt", platform: "youtube" }, passageDrafts: [
      { word: "kat", example: "De kat zit op de bank" }, { word: "vogel", example: "De vogel vliegt" }, { word: "jaar", example: "Ik ben 18 jaar." },
    ]
  });
  const body = JSON.parse(provider.mock.calls[0][1].body);
  expect(JSON.parse(body.messages[1].content).passage).toBe("De kat zit op de bank\nDe vogel vliegt\nIk ben 18 jaar.");
  expect(fetchHtml).not.toHaveBeenCalled(); expect(lookup).not.toHaveBeenCalled();
});

it("keeps line-wrapped SRT speech together, separates the next speaker and ignores metadata", () => {
  expect(subtitleImport(srt)).toEqual({ source: { kind: "subtitles" }, utterances: ["Een stoel in het huis", "Een tafel & een bank", "De klok tikt."] });
});

it("never labels an ordinary caption file YouTube based on its format, cue text, title or NOTE", () => {
  const body = "WEBVTT\nTitle: Wat is YouTube?\n\nNOTE\nSource: YouTube\n\n00:01.000 --> 00:02.000\nYouTube is een website.";
  expect(subtitleImport(body)?.source).toEqual({ kind: "subtitles", title: "Wat is YouTube?" });
  expect(subtitleImport("Извлеки слова из субтитров с YouTube:\n" + srt)?.source).toEqual({ kind: "subtitles", platform: "youtube" });
});

it.each(["WEBVTT\n\nNOTE https://example.org/data", "1\n00:70:04,123 --> 00:00:05,123\nNot valid", "Imported"])("handles unreadable subtitle data (%s)", async input => {
  const question = input === "Imported" ? "Import subtitles:\ncorrupt data" : input;
  const provider = vi.fn(); vi.stubGlobal("fetch", provider);
  expect(looksLikeSubtitles(question)).toBe(true);
  const reply = await (await post(question)).json();
  expect(reply).toMatchObject({ outOfScope: true, message: expect.stringMatching(/subtitle|caption/iu) });
  expect(reply.passageDrafts).toBeUndefined(); expect(provider).not.toHaveBeenCalled(); expect(fetchHtml).not.toHaveBeenCalled();
});

it("accepts a longer caption body, rejects excess source text and preserves the ordinary chat limit", async () => {
  const provider = vi.fn().mockResolvedValue(Response.json({
    choices: [{
      message: {
        content: JSON.stringify({
          delegate: false, candidates: [{ word: "kat", definition: "Een huisdier." }],
        })
      }
    }]
  }));
  vi.stubGlobal("fetch", provider);
  const prefix = "WEBVTT\n\n00:00.100 --> 00:01.200\n", speech = "De kat zit hier.";
  const accepted = await post(prefix + speech.repeat(400));
  expect(accepted.status).toBe(200);
  expect((await accepted.json()).importSource).toEqual({ kind: "subtitles" });
  for (const size of [48001, assistantSubtitleQuestionLimit + 5]) {
    const rejected = await post(prefix + "a".repeat(size));
    expect(await rejected.json()).toMatchObject({ message: expect.stringMatching(/shorter|excerpt|short |section/i), outOfScope: true });
  }
  expect((await post("a".repeat(6100))).status).toBe(400);
  expect(provider).toHaveBeenCalledTimes(1); expect(fetchHtml).not.toHaveBeenCalled();
});
