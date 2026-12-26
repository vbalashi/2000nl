import { createHash } from "node:crypto";
import type { DictionaryLookupPayload as Entry } from "@/lib/platform/lookupService";
import { asRecord, asString } from "@/lib/platform/platformApiContracts";
import { projectPlatformLexicalDetails, type resolvePlatformLexicalTargets } from "@/lib/platform/platformV2LexicalDetails";
import { normalizeAnswer, type Item } from "./model";

type Targets = Awaited<ReturnType<typeof resolvePlatformLexicalTargets>>;
export type DictionaryQuestion = Item & { dictionary: true; entryId: string; partnerEntryId?: string };

const fold = (s: string) => normalizeAnswer(s).toLowerCase();
const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 32);

function definition(entry: Entry) {
  const meanings = asRecord(entry.raw).meanings;
  return Array.isArray(meanings) && meanings.length === 1 && asString(asRecord(meanings[0]).definition);
}

function identity(entry: Entry) {
  return asString(asRecord(asRecord(entry.raw)._source).source_entry_key) ?? entry.id;
}

function leaks(text: string, answer: string) {
  const literal = fold(answer).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${literal}(?:$|[^\\p{L}\\p{N}])`, "u").test(fold(text));
}

// A number alone cannot determine a reflexive pronoun. Keep separable
// particles, but withhold these variants until prompts also specify person.
function needsPerson(forms: string[], context: string) {
  return forms.some(form => /(?:^|\s)(?:me|mij|mezelf|mijzelf|ons|onszelf|zich|zichzelf|je|jezelf|jou|jouzelf|jullie)(?:\s|$)/iu.test(form)) ||
    /\b(?:wederkerend|reflexief)\b|\bmet\s+['"‘’“”]?zich\b/iu.test(context);
}

function synonymMask(word: string) {
  return Array.from(word, (ch, i) => i && /\p{L}/u.test(ch) ? "·" : ch).join("");
}

function eligible(entry: Entry) {
  return entry.language_code === "nl" && entry.management_kind === "source" &&
    !!entry.dictionary_id && !!entry.headword?.trim() && !!entry.part_of_speech;
}

// Identity of a skill matches the editorial pack. A question also pins the
// actual wording and answers so an edit cannot silently regrade an old prompt.
export function dictionaryQuestions(
  sources: Entry[], targets: Targets, readable: ReadonlyMap<string, Entry>,
): DictionaryQuestion[] {
  const result = new Map<string, DictionaryQuestion>();
  for (const source of sources) {
    const lexical = projectPlatformLexicalDetails(source, targets);
    const meaning = definition(source);
    if (!eligible(source) || !meaning || !lexical || lexical.referenceOnly) continue;
    const word = source.headword;
    function add(skill: string, condition: string, cue: string, answers: string[], target?: Entry) {
      if (!answers.length || cue.length > 700 || answers.some(value => !value.trim() || value.length > 96 ||
        fold(word) === fold(value) || leaks(cue, value))) return;
      const key = "g1-" + digest([identity(source), skill, condition, target ? identity(target) : ""]);
      const id = (target ? "dict1_s_" : "dict1_p_") + source.id + "_" + digest([key, word, cue, answers]);
      result.set(id, { id, key, word, skill, task: "", cue, prompt: "___", input: true, answers,
        dictionary: true, entryId: source.id, ...(target && {partnerEntryId: target.id, partner: target.headword}) });
    }
    if (source.part_of_speech === "ww" || source.part_of_speech === "verb") {
      for (const skill of ["past_singular", "past_plural"] as const) {
        const variants = lexical.variants.filter(v => !v.excludedExercises.includes(skill) && v.forms[skill]?.length);
        for (const v of variants) {
          const label = v.label.trim();
          const answers = v.forms[skill]!;
          if (needsPerson(answers, [word, meaning, label, v.note].join(" "))) continue;
          if (variants.length > 1 && (!label || variants.some(other => other !== v && other.label.trim() === label))) continue;
          add(skill, v.condition, [meaning, label].filter(Boolean).join(" · "), answers);
        }
      }
    }
    for (const r of lexical.relations) {
      if (r.kind !== "synonym" || !r.targetEntryId || !r.targetHeadwordGroupId) continue;
      const target = readable.get(r.targetEntryId);
      if (!target || !eligible(target) || source.dictionary_id !== target.dictionary_id ||
          source.part_of_speech !== target.part_of_speech || target.id === source.id ||
          fold(target.headword) !== fold(r.text) || projectPlatformLexicalDetails(target)?.referenceOnly !== false ||
          lexical.relations.some(other => other.kind === "antonym" && fold(other.text) === fold(r.text))) continue;
      const clue = definition(target);
      if (!clue || target.headword.length < 2) continue;
      const pattern = synonymMask(target.headword);
      if (!pattern.includes("·")) continue;
      add("synonym", "", meaning + " → " + clue + " (" + pattern + ")", [target.headword], target);
    }
  }
  // Nearly identical glosses cannot reliably disambiguate the same mask.
  // Withhold conflicting answers even if the target definitions differ.
  const cues = new Map<string, Set<string>>();
  const visible = (item: DictionaryQuestion) => JSON.stringify([
    item.entryId, item.skill, item.partner ? synonymMask(fold(item.partner)) : fold(item.cue ?? ""),
  ]);
  for (const item of result.values()) {
    const key = visible(item);
    if (!cues.has(key)) cues.set(key, new Set());
    cues.get(key)!.add(JSON.stringify(item.answers.map(fold).sort()));
  }
  return [...result.values()].filter(item => cues.get(visible(item))!.size === 1);
}
