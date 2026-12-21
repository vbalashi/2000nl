import {
  PLATFORM_LEXICAL_FORM_SLOTS,
  type PlatformLexicalVariantV2,
  type PlatformWordDetailsV2,
} from "../../../../../packages/shared/types/platformV2";
import {wordFormDetail} from "./wordDetailsPresentation";

type Variant = PlatformLexicalVariantV2;
type Usage = Pick<Variant, "label" | "note"> & { examples: string[] };
export type LibraryFormScope = { forms: Variant["forms"]; display?: Variant["formDisplay"]; usage?: Usage };

const signature = (values?: string[]) =>
  JSON.stringify([...new Set(values?.map(value => value.trim()).filter(Boolean))].sort());

// Never infer a grammatical role from the order of an untyped list.
export function sharedLibraryForms(
  details: (PlatformWordDetailsV2 | undefined)[], headword: string, senseCount: number,
): LibraryFormScope | undefined {
  if (!details.length || details.length !== senseCount || !details.some(d => d?.lexical)) return;
  const variants: Variant[] = [];
  for (const detail of details) {
    const lexical = detail?.lexical;
    if (lexical) {
      if (!lexical.variants.length || (lexical.unitHeadword && lexical.unitHeadword !== headword)) return;
      variants.push(...lexical.variants);
    } else {
      // A legacy sibling can attest a plural but cannot supply variant context.
      const plural = wordFormDetail(detail, "zn")?.forms.filter(f => f.label === "Plural").map(f => f.value);
      if (!plural?.length) return;
      variants.push({ condition: "", label: "", forms: { plural }, excludedExercises: [] });
    }
  }
  const first = variants[0];
  const forms: Variant["forms"] = {};
  for (const key of PLATFORM_LEXICAL_FORM_SLOTS) {
    const values = first.forms[key];
    if (key === "forms" || !values?.length) continue;
    if (variants.every(v => signature(v.forms[key]) === signature(values))) forms[key] = values;
  }
  if (Object.keys(forms).length) return { forms };
  if (variants.some(v => v.formDisplay)) {
    if (first.formDisplay && variants.length === details.length &&
        variants.every(v => JSON.stringify(v.formDisplay) === JSON.stringify(first.formDisplay))) {
      return {forms: first.forms, display: first.formDisplay};
    }
    return;
  }
  const examples = first.forms.forms;
  if (examples?.length && variants.length === details.length && variants.every(v =>
    Object.keys(v.forms).length === 1 && signature(v.forms.forms) === signature(examples) &&
    v.label === first.label && v.note === first.note && !v.excludedExercises.length
  )) {
    return { forms, usage: {label: first.label, note: first.note, examples: examples.filter(e => e !== headword)} };
  }
}

// Presentation only. Practice must always read the complete original variants.
export function localVariants(variants: Variant[], shared?: LibraryFormScope): Variant[] {
  if (!shared) return variants;
  if (shared.usage) return [];
  if (shared.display) return variants.map(v => ({...v, formDisplay: undefined, forms: {}}));
  return variants.map(v => ({
    ...v,
    forms: Object.fromEntries(Object.entries(v.forms).filter(([key]) => !Object.hasOwn(shared.forms, key))),
  }));
}
