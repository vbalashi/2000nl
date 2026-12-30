import {
  isPlatformLexicalFormSlot,
  type PlatformLexicalDetailsV2,
  type PlatformLexicalRelationV2,
  type PlatformLexicalVariantV2,
  type PlatformSenseMatchEvidenceV2,
} from "../../../../packages/shared/types/platformV2";
import type { DictionaryLookupPayload } from "./lookupService";
import { asRecord, asString } from "./platformApiContracts";
import type { ServiceSupabase } from "./serverSupabase";

type LexicalTargetRequest = {
  sourceEntryId: string;
  targetSourceEntryKey: string;
};

type LexicalTarget = Required<Pick<PlatformLexicalRelationV2, "targetEntryId" | "targetHeadwordGroupId">>;

const EMPTY_TARGETS: ReadonlyMap<string, LexicalTarget> = new Map();
const TARGETS_PER_RPC = 100;
const MAX_SOURCE_KEY_LENGTH = 400;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Source dictionaries are assigned source management by the database trigger. */
function sourceLexicalRecord(entry: DictionaryLookupPayload) {
  const dictionary = Array.isArray(entry.dictionary) ? entry.dictionary[0] : entry.dictionary;
  const kind = dictionary?.kind ?? entry.dictionary_kind;
  if (kind === "user" || (entry.management_kind ?? (kind === "curated" ? "source" : null)) !== "source") return {};
  return asRecord(asRecord(entry.raw).lexical_v1);
}

export function isReferenceOnlyLexicalEntry(entry: DictionaryLookupPayload) {
  return sourceLexicalRecord(entry).reference_only === true;
}

/** Keep the legacy lookup shape without the lexical extension or its source evidence. */
export function legacyLookupRaw(raw: unknown) {
  const record = asRecord(raw);
  if (!Object.hasOwn(record, "lexical_v1")) return raw;
  const { lexical_v1: _lexical, ...legacy } = record;
  const source = asRecord(legacy._source);
  if (Object.hasOwn(source, "identity_evidence")) {
    const { identity_evidence: _identityEvidence, ...displaySource } = source;
    legacy._source = displaySource;
  }
  return legacy;
}

export function platformSenseMatchEvidence(
  entry: DictionaryLookupPayload,
): PlatformSenseMatchEvidenceV2 | undefined {
  const kind = entry.search_match_group;
  const text = asString(entry.search_matched_text);
  return text && (kind === "exact-headword" || kind === "lemma-or-inflection")
    ? { kind, text }
    : undefined;
}

export function projectPlatformLexicalDetails(
  entry: DictionaryLookupPayload,
  targets: ReadonlyMap<string, LexicalTarget> = EMPTY_TARGETS,
): PlatformLexicalDetailsV2 | undefined {
  return parseLexicalDetails(sourceLexicalRecord(entry), entry.id, entry.headword, targets);
}

// Only accept captions for the exact ordered list. Never apply stale metadata
// by index to a different form or expose editorial provenance.
function formDisplay(input: unknown, forms?: string[]): PlatformLexicalVariantV2["formDisplay"] {
  const block = asRecord(input);
  const language = asString(block.language);
  if (!language || !forms?.length || !Array.isArray(block.rows) || block.rows.length !== forms.length) return;
  const rows = [];
  for (const [index, raw] of block.rows.entries()) {
    const row = asRecord(raw);
    const label = asString(row.label);
    if (!label || row.form !== forms[index]) return;
    rows.push({form: forms[index], label, usage: asString(row.usage) ?? undefined,
      pattern: asString(row.pattern) ?? undefined, translation: asString(row.translation) ?? undefined});
  }
  return {language, rows, heading: asString(block.heading) ?? undefined,
    hint: asString(block.hint) ?? undefined, example: asString(block.example) ?? undefined,
    exampleTranslation: asString(block.example_translation) ?? undefined};
}

export function parseLexicalDetails(
  lexical: Record<string, unknown>, entryId = "", headword = "",
  targets: ReadonlyMap<string, LexicalTarget> = EMPTY_TARGETS,
): PlatformLexicalDetailsV2 | undefined {
  if (typeof lexical.reference_only !== "boolean") return undefined;

  const variants = records(lexical.variants).flatMap((record): PlatformLexicalVariantV2[] => {
    const condition = asString(record.condition);
    const excludedExercises = textList(record.excluded_exercises);
    if (!condition || typeof record.label !== "string" ||
        !Array.isArray(record.excluded_exercises) || excludedExercises.length !== record.excluded_exercises.length) return [];
    const forms = Object.fromEntries(Object.entries(asRecord(record.forms)).flatMap(([slot, alternatives]) => {
      if (!isPlatformLexicalFormSlot(slot)) return [];
      const values = textList(alternatives);
      return values.length ? [[slot, values] as const] : [];
    }));
    const note = asString(record.note);
    const display = Object.keys(forms).length === 1 ? formDisplay(record.form_display, forms.forms) : undefined;
    return [{
      ...(display ? {formDisplay: display} : {}),
      condition,
      label: record.label.trim(),
      forms,
      excludedExercises,
      ...(note ? { note } : {}),
    }];
  });
  const relations = records(lexical.relations).flatMap((record): PlatformLexicalRelationV2[] => {
    const kind = asString(record.kind);
    const text = asString(record.text);
    if (!kind || !text) return [];
    const note = asString(record.note);
    const sourceKey = targetSourceKey(record.target_key);
    const target = sourceKey ? targets.get(targetRequestKey(entryId, sourceKey)) : undefined;
    return [{ kind, text, ...(note ? { note } : {}), ...target }];
  });
  const components = textList(lexical.components);
  // A standalone expression can be displayed in full under a shorter lookup lemma.
  const unitHeadword = asString(lexical.unit_headword) ?? asString(headword);
  return {
    referenceOnly: lexical.reference_only,
    ...(unitHeadword ? { unitHeadword } : {}),
    variants,
    relations,
    ...(components.length ? { components } : {}),
  };
}

/** Resolve only declared source keys through the same-dictionary access RPC. */
export async function resolvePlatformLexicalTargets(
  service: ServiceSupabase,
  input: {
    entries: DictionaryLookupPayload[];
    userId: string | null;
    catalog: boolean;
    signal?: AbortSignal;
  },
): Promise<ReadonlyMap<string, LexicalTarget>> {
  const requested = new Map<string, LexicalTargetRequest>();
  for (const entry of input.entries) {
    const lexical = sourceLexicalRecord(entry);
    if (typeof lexical.reference_only !== "boolean") continue;
    for (const relation of records(lexical.relations)) {
      const sourceKey = targetSourceKey(relation.target_key);
      if (!sourceKey || !asString(relation.kind) || !asString(relation.text)) continue;
      requested.set(targetRequestKey(entry.id, sourceKey), {
        sourceEntryId: entry.id,
        targetSourceEntryKey: sourceKey,
      });
    }
  }
  if (!requested.size) return EMPTY_TARGETS;

  const requests = Array.from(requested.entries());
  const targets = new Map<string, LexicalTarget>();
  const ambiguous = new Set<string>();
  for (let offset = 0; offset < requests.length; offset += TARGETS_PER_RPC) {
    const batch = new Map(requests.slice(offset, offset + TARGETS_PER_RPC));
    try {
      const operation = service.supabase.rpc("resolve_platform_v2_lexical_targets", {
        p_user_id: input.userId,
        p_catalog: input.catalog,
        p_targets: Array.from(batch.values()),
      });
      const result = await (input.signal ? operation.abortSignal(input.signal) : operation);
      if (result.error) continue;
      for (const record of records(asRecord(result.data).targets)) {
        if (typeof record.sourceEntryId !== "string" || typeof record.targetSourceEntryKey !== "string") continue;
        const key = targetRequestKey(record.sourceEntryId, record.targetSourceEntryKey);
        const targetEntryId = uuid(record.entryId);
        const targetHeadwordGroupId = uuid(record.headwordGroupId);
        if (!batch.has(key) || !targetEntryId || !targetHeadwordGroupId || ambiguous.has(key)) continue;
        const previous = targets.get(key);
        if (previous && (previous.targetEntryId !== targetEntryId || previous.targetHeadwordGroupId !== targetHeadwordGroupId)) {
          targets.delete(key);
          ambiguous.add(key);
          continue;
        }
        targets.set(key, { targetEntryId, targetHeadwordGroupId });
      }
    } catch {
      // Relation text is still renderable. A missing target must remain inactive.
    }
  }
  return targets;
}

function targetRequestKey(sourceEntryId: string, targetSourceEntryKey: string) {
  return JSON.stringify([sourceEntryId, targetSourceEntryKey]);
}

function targetSourceKey(value: unknown) {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= MAX_SOURCE_KEY_LENGTH
    ? value
    : null;
}

function records(value: unknown) {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

function uuid(value: unknown) {
  return typeof value === "string" && UUID.test(value) ? value : null;
}

function textList(value: unknown) {
  return Array.isArray(value) ? value.flatMap((item) => asString(item) ?? []) : [];
}
