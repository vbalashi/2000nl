import type {
  EditorHeader,
  PersonalEditorSnapshot,
  PersonalField,
  PersonalSaveRequest,
  SavedPersonalSense,
} from "@/lib/training/personalArticleClient";
import type { InitialPersonalSense } from "./PersonalDictionaryEntryDraft";

export function applySavedSense(
  previous: PersonalEditorSnapshot | undefined,
  request: PersonalSaveRequest,
  id: string,
  revision: string,
): PersonalEditorSnapshot {
  const input = request.senses[0];
  const sense: SavedPersonalSense = { entryId: id, definition: input.definition, fields: input.fields ?? [] };
  const siblings = [...(previous?.senses ?? [])];
  const existing = siblings.findIndex((item) => item.entryId === id);
  const before = siblings.findIndex((item) => item.entryId === request.beforeEntryId);
  if (existing >= 0) siblings[existing] = sense;
  else siblings.splice(before >= 0 ? before : siblings.length, 0, sense);
  return {
    word: request.headword,
    partOfSpeech: request.partOfSpeech ?? null,
    article: request.article ?? null,
    kind: request.kind ?? "word",
    revision,
    senses: siblings,
  };
}

const sameFields = (left: InitialPersonalSense["fields"], right: InitialPersonalSense["fields"]) => {
  // PostgreSQL jsonb and the draft editor can return different property orders.
  const comparable = (fields: InitialPersonalSense["fields"]) =>
    fields?.map((field) => [
      field.kind,
      field.text,
      field.targetEntryId ?? null,
      field.children?.map((child) => [child.kind, child.text]) ?? [],
    ]) ?? [];
  return JSON.stringify(comparable(left)) === JSON.stringify(comparable(right));
};

type ConflictChoice = Readonly<Record<string, "saved" | "draft">>;
type Collision = {
  key: string;
  messageKey: "word" | "pos" | "article" | "definition" | "more";
  ordinal?: number;
  saved: string;
  draft: string;
};
const headerLabels = { word: "word", partOfSpeech: "pos", article: "article", kind: "word" } as const;
type DescribeField = (kind: PersonalField["kind"] | "explanation") => string;
function displayFields(fields: PersonalField[] | undefined, describe: DescribeField) {
  return (
    fields
      ?.map((field) =>
        [
          describe(field.kind),
          field.text,
          field.targetEntryId,
          ...(field.children ?? []).map((child) => describe(child.kind) + " · " + child.text),
        ]
          .filter(Boolean)
          .join(" · "),
      )
      .join("\n") ?? ""
  );
}

export function personalDraftConflicts(
  previous: PersonalEditorSnapshot,
  latest: PersonalEditorSnapshot,
  local: EditorHeader,
  localSenses: InitialPersonalSense[],
  describe: DescribeField,
) {
  const result: Collision[] = [];
  for (const key of Object.keys(headerLabels) as (keyof EditorHeader)[]) {
    if (previous[key] !== local[key] && previous[key] !== latest[key] && local[key] !== latest[key])
      result.push({ key, messageKey: headerLabels[key], saved: latest[key] ?? "", draft: local[key] ?? "" });
  }
  for (const [index, saved] of latest.senses.entries()) {
    const draft = localSenses.find((item) => item.entryId === saved.entryId);
    const base = previous.senses.find((item) => item.entryId === saved.entryId);
    if (!draft || !base) continue;
    const ordinal = index + 1;
    if (
      base.definition !== saved.definition &&
      base.definition !== draft.definition &&
      saved.definition !== draft.definition
    )
      result.push({
        key: saved.entryId + ".definition",
        messageKey: "definition",
        ordinal,
        saved: saved.definition,
        draft: draft.definition,
      });
    if (
      !sameFields(base.fields, saved.fields) &&
      !sameFields(base.fields, draft.fields) &&
      !sameFields(draft.fields, saved.fields)
    )
      result.push({
        key: saved.entryId + ".fields",
        messageKey: "more",
        ordinal,
        saved: displayFields(saved.fields, describe),
        draft: displayFields(draft.fields, describe),
      });
  }
  return result;
}

/** Keep the user's changed fields; take untouched fields and article membership from the new snapshot. */
export function rebasePersonalDraft(
  previous: PersonalEditorSnapshot,
  latest: PersonalEditorSnapshot,
  local: EditorHeader,
  localSenses: InitialPersonalSense[],
  choices: ConflictChoice,
) {
  const header: EditorHeader = {
    word: choices.word === "saved" || local.word === previous.word ? latest.word : local.word,
    partOfSpeech:
      choices.partOfSpeech === "saved" || local.partOfSpeech === previous.partOfSpeech
        ? latest.partOfSpeech
        : local.partOfSpeech,
    article:
      choices.article === "saved" || local.article === previous.article ? latest.article : local.article,
    kind: choices.kind === "saved" || local.kind === previous.kind ? latest.kind : local.kind,
  };
  const senses: InitialPersonalSense[] = latest.senses.map((saved) => {
    const draft = localSenses.find((item) => item.entryId === saved.entryId);
    const base = previous.senses.find((item) => item.entryId === saved.entryId);
    if (!draft || !base) return saved;
    const definition =
      choices[saved.entryId + ".definition"] === "saved" || draft.definition === base.definition
        ? saved.definition
        : draft.definition;
    const fields =
      choices[saved.entryId + ".fields"] === "saved" || sameFields(draft.fields, base.fields)
        ? saved.fields
        : draft.fields;
    return {
      ...draft,
      definition,
      fields,
      dirty: definition !== saved.definition || !sameFields(fields, saved.fields),
    };
  });
  // Keep new drafts adjacent to their previous successor. A locally edited meaning
  // which was removed remotely remains an unsaved draft until the learner saves it.
  for (let index = 0; index < localSenses.length; index++) {
    const draft = localSenses[index];
    if (draft.entryId && (!draft.dirty || latest.senses.some((item) => item.entryId === draft.entryId)))
      continue;
    const nextSaved = localSenses
      .slice(index + 1)
      .find((item) => item.entryId && latest.senses.some((saved) => saved.entryId === item.entryId));
    const before = nextSaved ? senses.findIndex((item) => item.entryId === nextSaved.entryId) : senses.length;
    senses.splice(before, 0, { ...draft, entryId: undefined, dirty: true });
  }
  return {
    header,
    senses,
    headerDirty: Object.entries(header).some(([key, value]) => value !== latest[key as keyof EditorHeader]),
  };
}
