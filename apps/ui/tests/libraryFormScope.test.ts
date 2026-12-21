import {expect, test} from "vitest";
import type {PlatformLexicalVariantV2, PlatformWordDetailsV2} from "../../../packages/shared/types/platformV2";
import {sharedLibraryForms, localVariants} from "@/components/practice/article/libraryFormScope";
import {buildMorphologyPracticePrompts} from "@/lib/training/morphologyPractice";

function variant(forms: PlatformLexicalVariantV2["forms"], label = ""): PlatformLexicalVariantV2 {
  return {condition: "unit", label, forms, excludedExercises: []};
}

function details(...variants: PlatformLexicalVariantV2[]): PlatformWordDetailsV2 {
  return {
    entryId: "test", forms: [], lexicalRelations: [], labels: [], grammarNotes: [],
    pronunciationNotes: [], references: [], usageNotes: [],
    lexical: {unitHeadword: "bank", variants, referenceOnly: false, relations: []},
  };
}

test("shares a plural once while preserving local diminutives and original exercise policy", () => {
  const a = variant({plural: ["banken"], diminutive: ["bankje"]});
  const b = {...variant({plural: ["banken"]}), excludedExercises: ["plural"]};
  const items = [details(a), details(b)];
  const shared = sharedLibraryForms(items, "bank", 2);
  expect(shared?.forms).toEqual({plural: ["banken"]});
  expect(localVariants([a], shared)[0].forms).toEqual({diminutive: ["bankje"]});
  expect(localVariants([b], shared)[0].excludedExercises).toEqual(["plural"]);
  const prompts = items.map(({lexical, entryId}) => buildMorphologyPracticePrompts({
    lexical, entryId, headword: "bank", meaning: "een zitmeubel",
  }).map(prompt => prompt.slot));
  expect(prompts).toEqual([["plural", "diminutive"], []]);
});

test("incomplete groups, distinct units, and a missing construction never attest a common form", () => {
  const a = variant({plural: ["banken"]});
  const one = details(a);
  expect(sharedLibraryForms([one], "bank", 2)).toBeUndefined();
  expect(sharedLibraryForms([one], "other", 1)).toBeUndefined();
  expect(sharedLibraryForms([one, undefined], "bank", 2)).toBeUndefined();
  expect(sharedLibraryForms([one, details(a, variant({}))], "bank", 2)).toBeUndefined();
});

test("requires equal sets per slot and accepts a legacy sibling only for its attested plural", () => {
  const a = details(variant({plural: ["a", "b"]}));
  const b = details(variant({plural: ["b", "a"]}));
  const c = details(variant({plural: ["a"]}));
  expect(sharedLibraryForms([a,b], "bank", 2)?.forms).toEqual({plural: ["a","b"]});
  expect(sharedLibraryForms([a,c], "bank", 2)).toBeUndefined();
  const legacy = {...details(), lexical: undefined, forms: [{
    formId: "test-plural", kind: {sourceValue: "plural", termId: "kind.plural", messageKey: "plural"}, text: "a", features: [],
  }]};
  expect(sharedLibraryForms([legacy,c], "bank", 2)?.forms).toEqual({plural: ["a"]});
});

test("keeps the usage explanation, omits the repeated lemma and never merges different contexts", () => {
  const a = {...variant({forms: ["bank", "bank van"]}, "context"), note: "rule"};
  const item = details(a);
  const scope = sharedLibraryForms([item,item], "bank", 2);
  expect(scope?.usage).toEqual({label: "context", note: "rule", examples: ["bank van"]});
  expect(localVariants([a], scope)).toEqual([]);
  expect(sharedLibraryForms([item, details({...a, note:"other"})], "bank", 2)).toBeUndefined();
});
