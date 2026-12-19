import { describe, expect, it } from "vitest";
import { buildMorphologyPracticePrompts, matchesMorphologyAnswer } from "@/lib/training/morphologyPractice";
import type { PlatformLexicalDetailsV2 } from "../../../packages/shared/types/platformV2";

const source = {entryId: "sense-1", headword: "ster", meaning: "Een voorwerp met punten"};

function detail(variants: PlatformLexicalDetailsV2["variants"]): PlatformLexicalDetailsV2 {
  return {referenceOnly: false, variants, relations: []};
}

describe("scoped morphology practice prompts", () => {
  it("keeps the original spelling, selected meaning, and same-context alternatives", () => {
    const lexical = {...detail([{
      condition: "unit",
      label: "In de naam van een marktkraam",
      forms: {plural: ["Sterren", "Sters", "Sterren"], forms: ["de Ster"]},
      excludedExercises: [],
    }]), unitHeadword: "Ster"};
    expect(buildMorphologyPracticePrompts({...source, lexical})).toEqual([{
      id: JSON.stringify(["sense-1", "unit", "plural"]),
      lemma: "Ster",
      meaning: source.meaning,
      context: "In de naam van een marktkraam",
      slot: "plural",
      answers: ["Sterren", "Sters"],
    }]);
    expect(matchesMorphologyAnswer("sterren", ["Sterren"])).toBe(false);
    expect(matchesMorphologyAnswer("  Sters  ", ["Sterren", "Sters"])).toBe(true);
    expect(matchesMorphologyAnswer("foto's", ["foto’s"])).toBe(true);
    expect(matchesMorphologyAnswer("   liep   weg  ", ["liep weg"])).toBe(true);
    expect(matchesMorphologyAnswer("weg liep", ["liep weg"])).toBe(false);
  });

  it("masks answers in editorial prose and keeps different scopes separate", () => {
    const lexical = detail([
      {condition: "material", label: "In een schoolschrift staat lijntjes", forms: {plural: ["lijntjes"]}, excludedExercises: []},
      {condition: "drawing", label: "In een schema staat lijnen", forms: {plural: ["lijnen"]}, excludedExercises: []},
    ]);
    const prompts = buildMorphologyPracticePrompts({...source, lexical, meaning: "Een teken zoals lijnen"});
    expect(prompts).toMatchObject([
      {meaning: "Een teken zoals …", context: "In een schoolschrift staat …", answers: ["lijntjes"]},
      {meaning: "Een teken zoals …", context: "In een schema staat …", answers: ["lijnen"]},
    ]);
    expect(prompts[0].id).not.toEqual(prompts[1].id);
  });

  it("omits prompts whose competing variants cannot be distinguished after masking", () => {
    const lexical = detail([
      {condition: "first", label: "Meervoud vormen", forms: {plural: ["vormen"]}, excludedExercises: []},
      {condition: "second", label: "Meervoud vorms", forms: {plural: ["vorms"]}, excludedExercises: []},
    ]);
    expect(buildMorphologyPracticePrompts({...source, lexical})).toEqual([]);
  });

  it("applies exclusions only to the scoped construction and treats reference-only senses as browseable", () => {
    const lexical = detail([
      {condition: "state", label: "Voor een toestand", forms: {present_hij: ["smeert"], past_participle: ["gesmeerd"], auxiliary: ["zijn"], replacement_infinitive: ["smeren"]}, excludedExercises: ["perfectum"]},
      {condition: "action", label: "Voor een handeling", forms: {present_hij: ["smeert"], past_participle: ["gesmeerd"], auxiliary: ["hebben"]}, excludedExercises: []},
    ]);
    const prompts = buildMorphologyPracticePrompts({...source, lexical});
    expect(prompts.filter(prompt => prompt.context === "Voor een toestand").map(prompt => prompt.slot)).toEqual(["present_hij"]);
    expect(prompts.filter(prompt => prompt.context === "Voor een handeling").map(prompt => prompt.slot)).toEqual(["present_hij", "past_participle", "auxiliary"]);
    expect(buildMorphologyPracticePrompts({...source, lexical: {...lexical, referenceOnly: true}})).toEqual([]);
    expect(buildMorphologyPracticePrompts({...source, meaning: undefined, lexical})).toEqual([]);
  });
});
