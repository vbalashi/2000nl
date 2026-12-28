import { captionFormatFor } from "@/lib/translation/captionAlignment";
import { describe, expect, test } from "vitest";
import {
  buildOpenAITranslationMessages,
  parseOpenAITranslationResult,
} from "@/lib/translation/openaiTranslationContract";

describe("OpenAI translation model contract", () => {
  test("builds the production request with all contextual fields", () => {
    const messages = buildOpenAITranslationMessages(
      ["enorm toe."],
      "ru",
      {
        sourceLanguageCode: "nl",
        purpose: "youtube-span-translation",
        partOfSpeech: "bijwoord",
        partOfSpeechCode: "bw",
        contextText:
          "Plotseling nemen de kansen om leven in het universum te vinden enorm toe.",
      },
    );

    expect(messages[0]).toMatchObject({ role: "system" });
    expect(messages[0].content).toContain("Preserve the selection boundaries");
    expect(buildOpenAITranslationMessages(["enorm toe."], "ru", {
      purpose: "youtube-phrase-practice",
    })[0].content).not.toContain("Preserve the selection boundaries");
    const payload = JSON.parse(messages[1].content);
    expect(payload).toMatchObject({
      targetLanguage: "Russian",
      targetLanguageCode: "ru",
      commentLanguage: "Russian",
      sourceLanguageCode: "nl",
      purpose: "youtube-span-translation",
      partOfSpeech: "bijwoord",
      partOfSpeechCode: "bw",
      texts: ["enorm toe."],
      contextText:
        "Plotseling nemen de kansen om leven in het universum te vinden enorm toe.",
      responseFormat: {
        translations: ["string"],
        literalTranslations: ["string"],
        note: "string | null",
      },
    });
  });

  test("parses the production response including aligned literal translations", () => {
    expect(
      parseOpenAITranslationResult(
        JSON.stringify({
          translations: ["резко возрастают."],
          literalTranslations: ["огромный палец ноги."],
          note: "Здесь это часть разделяемого глагола.",
        }),
        1,
      ),
    ).toEqual({
      translations: ["резко возрастают."],
      literalTranslations: ["огромный палец ноги."],
      note: "Здесь это часть разделяемого глагола.",
    });
  });
});

describe("opt-in caption alignment", () => {
  const text = "Ik bel  hem op.";
  const unit = { indices: [1, 3], kind: "separable", lemma: "opbellen", gloss: "звоню" };
  test("only indexes single opted-in captions, keeping punctuation attached", () => {
    const call = (texts: string[], enabled = true) => JSON.parse(buildOpenAITranslationMessages(texts, "ru",
      enabled ? { alignment: "caption-v1" } : {})[1].content);
    expect(call([text]).indexedTokens).toEqual([[0, "Ik"], [1, "bel"], [2, "hem"], [3, "op."]]);
    expect(call([text], false)).not.toHaveProperty("indexedTokens");
    expect(call([text, text])).not.toHaveProperty("indexedTokens");
  });
  test("a contextual play on a quotation uses spoken words, rejects invented references and drops literal components", () => {
    const current = "Hier is A in B.";
    const quote = "A voor B";
    const context = "Ze zegt A voor B.";
    expect(captionFormatFor(context).json_schema.schema.properties.alignment.items.required).toContain("reference");
    expect(captionFormatFor().json_schema.schema.properties.alignment.items.required).not.toContain("reference");
    const result = (reference: string) => parseOpenAITranslationResult(JSON.stringify({
      translations: ["Een grap."], alignment: [{ indices: [2, 3, 4], kind: "wordplay", lemma: "invented idiom",
        gloss: "Een grap.", components: [{ index: 2, gloss: "literal" }], reference }],
    }), 1, current, context).alignment?.[0];
    expect(result(quote)).toMatchObject({ kind: "expression", wordplay: true, lemma: "A in B", reference: quote,
      wordGlosses: [null, null, null] });
    expect(result("not in the dialogue")).not.toHaveProperty("reference");
  });

  test("keeps component translations in token order without guessing missing meanings", () => {
    const group = { indices: [1, 2], kind: "expression", lemma: "op tijd", gloss: "вовремя" };
    const read = (components: unknown) => parseOpenAITranslationResult(
      JSON.stringify({ translations: ["Я вовремя."], alignment: [{ ...group, components }] }), 1, "Ik op tijd").alignment;
    const time = { index: 2, gloss: " время " };
    expect(read([time, { index: 1, gloss: "на" }])).toEqual([{ ...group, wordGlosses: ["на", "время"] }]);
    expect(read([time])).toEqual([{ ...group, wordGlosses: [null, "время"] }]);
    for (const invalid of [[time, time], [{ index: 0, gloss: "я" }], [{ index: 2, gloss: "вовремя" }], [{ index: 2, gloss: "x\ny" }]]) {
      expect(read(invalid)).toEqual([{ ...group, wordGlosses: [null, null] }]);
    }
  });
  test("discards malformed links without discarding the translation", () => {
    const parse = (alignment: unknown) => parseOpenAITranslationResult(
      JSON.stringify({ translations: ["Я ему звоню."], alignment }), 1, text);
    expect(parse([unit, { ...unit, indices: [1, 2] }, { ...unit, indices: [3, 5] }]).alignment).toEqual([unit]);
    for (const indices of [[-1], [1, 1], [1, 2.5], [3, 2], [1], [0, 4], ["0", 3]]) {
      expect(parse([{ ...unit, indices }])).toEqual({ translations: ["Я ему звоню."], note: null });
    }
    expect(parse([{ ...unit, lemma: "" }]).alignment).toBeUndefined();
    expect(parseOpenAITranslationResult(JSON.stringify({ translations: ["ok"], alignment: [unit] }), 1)).not.toHaveProperty("alignment");
  });
});

test("Pontix asks for an explanation in the original language even when the language is inferred", () => {
  for (const sourceLanguageCode of ["auto", "ru"]) {
    const [system, user] = buildOpenAITranslationMessages(["коса"], "ru", {
      purpose: "pontix-phrase", sourceLanguageCode, contextText: "Песчаная коса уходила в море.",
    });
    expect(system.content).toContain("plain-language definition");
    expect(JSON.parse(user.content)).toMatchObject({ texts: ["коса"], targetLanguageCode: "ru", sourceLanguageCode });
  }
  expect(buildOpenAITranslationMessages(["коса"], "ru", {
    purpose: "youtube-phrase-practice",
  })[0].content).not.toContain("plain-language definition");
});

test("Pontix asks for a real contrast before rendering a literal alternative", () => {
  const [system, user] = buildOpenAITranslationMessages(["Kom langs bij onze voorstelling."], "ru", {
    purpose: "pontix-phrase", sourceLanguageCode: "nl",
  });
  expect(system.content).toContain("real contrast in meaning");
  expect(system.content).toContain("Do not copy the sentence");
  expect(JSON.parse(user.content).responseFormat.literalTranslations).toContain("literal image");
  const other = buildOpenAITranslationMessages(["Kom langs."], "ru", { purpose: "youtube-phrase-practice" });
  expect(JSON.parse(other[1].content).responseFormat.literalTranslations).toEqual(["string"]);
});
