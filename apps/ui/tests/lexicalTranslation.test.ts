import { createHash } from "node:crypto";
import { platformV2ContentRevision, projectPlatformV2WordDetails } from "@/lib/platform/platformV2RichContent";
import { lexicalTranslationFields, translatedLexicalDetails } from "@/lib/translation/lexicalTranslation";
import { expect, test } from "vitest";
import { buildDictionaryMeaningTranslationInventory, parseDictionaryMeaningTranslationResult } from "@/lib/translation/dictionaryMeaningTranslationContract";
import { buildDictionaryMeaningTranslationArtifact } from "@/lib/translation/dictionaryMeaningTranslationArtifact";
import { dictionaryMeaningTranslationCoverage } from "@/lib/translation/dictionaryMeaningTranslationReadiness";
import { projectPlatformLexicalDetails } from "@/lib/platform/platformV2LexicalDetails";

const word = { id:"x", headword:"huis", management_kind:"source", raw:{
  meanings:[{definition:"een gebouw"}],
  lexical_v1:{reference_only:false,
    variants:[{condition:"base",label:"",forms:{plural:["huizen"],diminutive:["huisje"]},excluded_exercises:[]}],
    relations:[{kind:"synonym",text:"woning",target_key:"private-key"},{kind:"antonym",text:"buiten"}]}
}};
function inventory(source: typeof word) {
  return buildDictionaryMeaningTranslationInventory({word:source,entryId:"x",sourceContentFingerprint:"current",
    sourceLanguageCode:"nl",targetLanguageCode:"ru"});
}

test("source translation covers typed forms and unlinked words without exposing target keys",()=>{
  const request = inventory(word);
  expect(request.content.map(f=>f.role)).toEqual(["definition","form","form","synonym","antonym"]);
  expect(JSON.stringify(request)).not.toContain("private-key");
  const texts = ["здание","дома","домик","жилище","снаружи"];
  const result = parseDictionaryMeaningTranslationResult(JSON.stringify({
    entryTranslation:{primaryText:"дом",alternativeTexts:[],note:null,baseText:null},
    contentTranslations:request.content.map(({fieldId},i)=>({fieldId,text:texts[i]})),
  }),request);
  const overlay = buildDictionaryMeaningTranslationArtifact(result);
  expect(dictionaryMeaningTranslationCoverage(request,overlay).requestComplete).toBe(true);
  const read = (source: typeof word)=>translatedLexicalDetails(projectPlatformLexicalDetails(source)!,overlay,"ru");
  expect(read(word).variants[0].gloss?.forms).toEqual({plural:["дома"],diminutive:["домик"]});
  expect(read(word).relations.map(r=>r.gloss?.text)).toEqual(["жилище","снаружи"]);
  const changed=structuredClone(word);
  changed.raw.lexical_v1.variants[0].forms.plural=["ander"];
  changed.raw.lexical_v1.relations.reverse();
  expect(dictionaryMeaningTranslationCoverage(inventory(changed),overlay).requestComplete).toBe(false);
  expect(read(changed).variants[0].gloss?.forms.plural).toEqual([null]);
  expect(read(changed).relations.every(r=>!r.gloss)).toBe(true);
});

test("optional relation translations bind to their own sense context without changing requests or revisions", () => {
  const relations = [
    { kind: "compare", text: "bank", note: "A seat for two." },
    { kind: "synonym", text: "lender", note: "One who lends." },
  ];
  const lexical = { referenceOnly: false, variants: [], relations };
  const id = (key: string, text: string, context: unknown) =>
    `lexical:${key}:${createHash("sha256").update(JSON.stringify([text, context])).digest("hex").slice(0, 32)}`;
  const synonymKey = id("r1:synonym", "lender", "One who lends.");
  const overlay = { lexical: {
    [id("r0:text", "bank", ["compare", "A seat for two."])]: "скамья",
    [id("r0:note", "A seat for two.", ["compare", "bank"])]: "На ней сидят вдвоём.",
    [synonymKey]: "кредитор",
    [id("r1:note", "One who lends.", ["synonym", "lender"])]: "Тот, кто даёт в долг.",
  } };
  const fields = lexicalTranslationFields({ lexical_v1: { reference_only: false, relations } });
  expect(fields).toEqual([{ fieldId: synonymKey, role: "synonym", text: "lender" }]);
  const translated = translatedLexicalDetails(lexical, overlay, "ru");
  expect(translated.relations.map(r => r.gloss)).toEqual([
    { targetLanguageCode: "ru", text: "скамья", note: "На ней сидят вдвоём." },
    { targetLanguageCode: "ru", text: "кредитор", note: "Тот, кто даёт в долг." },
  ]);
  const revision = (value: typeof translated) =>
    platformV2ContentRevision(word.id, [], projectPlatformV2WordDetails(word, [], value), null);
  expect(revision(translated)).toBe(revision(lexical));
  for (const change of [{ kind: "usage" }, { text: "bench" }, { note: "A place to sit." }]) {
    const changed = { ...lexical, relations: [{ ...relations[0], ...change }] };
    expect(translatedLexicalDetails(changed, overlay, "ru")).toBe(changed);
  }
  const reversed = { ...lexical, relations: [...relations].reverse() };
  expect(translatedLexicalDetails(reversed, overlay, "ru")).toBe(reversed);
});
