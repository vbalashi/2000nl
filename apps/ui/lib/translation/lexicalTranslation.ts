import { createHash } from "node:crypto";
import { PLATFORM_LEXICAL_FORM_SLOTS, type PlatformLexicalDetailsV2 } from "../../../../packages/shared/types/platformV2";
import { asRecord, asString } from "../platform/platformApiContracts";
import { parseLexicalDetails } from "../platform/platformV2LexicalDetails";
import type { DictionaryMeaningTranslationRequestV1 } from "./dictionaryMeaningTranslationContract";

type Field = DictionaryMeaningTranslationRequestV1["content"][number];

// The worker and the gated lookup both receive raw. Neither access metadata
// nor resolved targets are part of the text sent for translation.
export function lexicalTranslationFields(raw: Record<string, unknown>): Field[] {
  const lexical = parseLexicalDetails(asRecord(raw.lexical_v1));
  if (!lexical || lexical.referenceOnly) return [];
  const fields: Field[] = [];
  visit(lexical, (field) => { fields.push(field); });
  return fields;
}

function lexicalFieldId(key: string, text: string, context: unknown) {
  const hash = createHash("sha256").update(JSON.stringify([text, context])).digest("hex").slice(0, 32);
  return `lexical:${key}:${hash}`;
}

// Bind individual results to their original context even when a retained
// overlay predates a change to lexical_v1. Never match by spelling alone.
function visit(lexical: PlatformLexicalDetailsV2, consume: (field: Field) => void) {
  function add(key: string, role: Field["role"], text: string, context: unknown) {
    consume({ fieldId: lexicalFieldId(key, text, context), role, text });
  }
  lexical.variants.forEach((v, i) => {
    const context = [v.condition, v.label, v.note];
    for (const slot of PLATFORM_LEXICAL_FORM_SLOTS) {
      v.forms[slot]?.forEach((value, j) => add(`v${i}:${slot}:${j}`, "form", value, context));
    }
    if (v.label) add(`v${i}:label`, "usage-note", v.label, context);
    if (v.note) add(`v${i}:note`, "usage-note", v.note, context);
  });
  lexical.relations.forEach((r, i) => {
    if (r.kind === "synonym" || r.kind === "antonym") {
      add(`r${i}:${r.kind}`, r.kind, r.text, r.note);
    }
  });
}

export function translatedLexicalDetails(
  lexical: PlatformLexicalDetailsV2, overlay: unknown, targetLanguageCode: string,
): PlatformLexicalDetailsV2 {
  const translations = asRecord(asRecord(overlay).lexical);
  if (!Object.keys(translations).length) return lexical;
  const values = new Map<string, string>();
  function read(fieldId: string) {
    const text = asString(translations[fieldId]);
    if (text) values.set(fieldId.slice(8, fieldId.lastIndexOf(":")), text);
  }
  visit(lexical, ({ fieldId }) => read(fieldId));
  // Optional editorial overlays. Do not extend the worker inventory or
  // invalidate existing translations when an explanation is unavailable.
  lexical.relations.forEach((r, i) => {
    if (r.kind !== "synonym" && r.kind !== "antonym") {
      read(lexicalFieldId(`r${i}:text`, r.text, [r.kind, r.note]));
    }
    if (r.note) read(lexicalFieldId(`r${i}:note`, r.note, [r.kind, r.text]));
  });
  if (!values.size) return lexical;
  return {
    ...lexical,
    variants: lexical.variants.map((v, i) => ({
      ...v,
      gloss: {
        targetLanguageCode,
        label: values.get(`v${i}:label`),
        note: values.get(`v${i}:note`),
        forms: Object.fromEntries(Object.entries(v.forms).map(([slot, alternatives]) =>
          [slot, alternatives?.map((_, j) => values.get(`v${i}:${slot}:${j}`) ?? null)])),
      },
    })),
    relations: lexical.relations.map((r, i) => {
      const key = r.kind === "synonym" || r.kind === "antonym" ? r.kind : "text";
      const text = values.get(`r${i}:${key}`);
      const note = values.get(`r${i}:note`);
      return text ? { ...r, gloss: { targetLanguageCode, text, ...(note ? { note } : {}) } } : r;
    }),
  };
}
