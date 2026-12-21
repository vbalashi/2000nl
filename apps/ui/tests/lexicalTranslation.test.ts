import { expect, test } from "vitest";
import { buildDictionaryMeaningTranslationInventory, parseDictionaryMeaningTranslationResult } from "@/lib/translation/dictionaryMeaningTranslationContract";
import { buildDictionaryMeaningTranslationArtifact } from "@/lib/translation/dictionaryMeaningTranslationArtifact";
import { dictionaryMeaningTranslationCoverage } from "@/lib/translation/dictionaryMeaningTranslationReadiness";
import { translatedLexicalDetails } from "@/lib/translation/lexicalTranslation";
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
