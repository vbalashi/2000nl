import type { ImportCollectionTarget, ImportCollectionReceipt } from "@/lib/platform/personalCardAssistantContract";
import { supabase } from "../supabaseClient";

export type PersonalField = {
  kind: "example" | "note" | "synonym" | "reference" | "expression";
  text: string;
  targetEntryId?: string;
  children?: {kind: "example" | "explanation"; text: string}[];
};
export type PersonalSense = {entryId?: string; definition: string; fields?: PersonalField[]};

export type EditorHeader = {
  word: string;
  partOfSpeech: string | null;
  article: "de" | "het" | null;
  kind: "word" | "expression";
};
export type SavedPersonalSense = { entryId: string; definition: string; fields: PersonalField[] };
export type PersonalEditorSnapshot = EditorHeader & { revision: string; senses: SavedPersonalSense[] };
type EditorEntry = {
  id: string;
  headword: string;
  part_of_speech: string | null;
  gender: string | null;
  raw: {
    definition?: string;
    meanings?: { definition?: string }[];
    personalKind?: string;
    personalFields?: PersonalField[];
    example?: string | { source?: string };
    notes?: string;
  };
};

export async function readPersonalEditor(anchor: string): Promise<PersonalEditorSnapshot> {
  const { data, error } = await supabase.rpc("read_personal_article_editor_v1", { p_anchor: anchor });
  if (error) throw new Error(error.message);
  const { revision, entries } = data as { revision: string; entries: EditorEntry[] };
  if (!revision || !entries.some((entry) => entry.id === anchor))
    throw new Error("personal_article_unavailable");
  const first = entries[0];
  return {
    revision,
    word: first.headword,
    partOfSpeech: first.part_of_speech,
    article: first.gender === "de" || first.gender === "het" ? first.gender : null,
    kind: first.raw.personalKind === "expression" ? "expression" : "word",
    senses: entries.map(({ id, raw }) => {
      const legacy: PersonalField[] = [];
      const example = typeof raw.example === "string" ? raw.example : raw.example?.source;
      if (example) legacy.push({ kind: "example", text: example });
      if (raw.notes) legacy.push({ kind: "note", text: raw.notes });
      return {
        entryId: id,
        definition: raw.definition ?? raw.meanings?.[0]?.definition ?? "",
        fields: raw.personalFields ?? legacy,
      };
    }),
  };
}

export type PersonalSaveRequest = {
  importCollection?: ImportCollectionTarget;
  requestId: string;
  expectedUserId?: string;
  changeArticleHeader: boolean;
  expectedRevision: string | null;
  languageCode: string;
  headword: string;
  partOfSpeech?: string | null;
  article?: "de" | "het" | null;
  kind?: "word" | "expression";
  senses: PersonalSense[];
  anchorEntryId?: string | null;
  beforeEntryId?: string | null;
};
export class PersonalSaveRejected extends Error {}
export class PersonalImportAlreadySaved extends PersonalSaveRejected {
  constructor(readonly entryId: string | null) { super("personal_import_item_changed"); }
}

export async function savePersonalArticle(
  input: PersonalSaveRequest,
): Promise<{ ids: string[]; revision: string; importCollection?: ImportCollectionReceipt }> {
  const operation = input.importCollection ? "save_imported_personal_article_v1" : "save_personal_article_v2";
  const { data, error } = await supabase.rpc(operation, {
    ...(input.importCollection && { p_import: input.importCollection }),
    p_request_id: input.requestId,
    p_expected_revision: input.expectedRevision,
    p_language: input.languageCode,
    p_headword: input.headword,
    p_part: input.partOfSpeech ?? null,
    p_header: {
      article: input.article,
      kind: input.kind,
      expectedUserId: input.expectedUserId,
      changeArticleHeader: input.changeArticleHeader,
    },
    p_senses: input.senses.map((sense) =>
      !sense.entryId && input.beforeEntryId ? { ...sense, insertBeforeEntryId: input.beforeEntryId } : sense,
    ),
    p_anchor: input.anchorEntryId ?? null,
  });
  if (error) {
    if (input.importCollection && error.message === "personal_import_item_changed") {
      let entryId: string | null = null;
      try {
        const detail = JSON.parse(error.details);
        if (typeof detail?.entryId === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(detail.entryId)) {
          entryId = detail.entryId;
        }
      } catch { /* The confirmed entry can be unavailable. */ }
      throw new PersonalImportAlreadySaved(entryId);
    }
    // SQLSTATE responses report a rolled-back transaction. Network/proxy failures
    // can arrive after a commit and must retain the original request.
    if (/^[0-9A-Z]{5}$/.test(error.code ?? "")) throw new PersonalSaveRejected(error.message);
    throw new Error(error.message);
  }
  if (
    !Array.isArray(data?.ids) ||
    data.ids.length !== input.senses.length ||
    typeof data.revision !== "string" ||
    (input.importCollection && (!data.importCollection || typeof data.importCollection.id !== "string" ||
      typeof data.importCollection.name !== "string" || !Array.isArray(data.importCollection.labelIds) ||
      !Array.isArray(data.importCollection.labelNames) || data.importCollection.labelNames.length !== data.importCollection.labelIds.length ||
      !data.importCollection.labelNames.every((name: unknown) => typeof name === "string" && name.length > 0) ||
      !data.importCollection.labelIds.every((id: unknown) => typeof id === "string") ||
      !data.ids.every((id: unknown) => typeof id === "string" && id.length > 0)))
  )
    throw new Error("personal_article_receipt_unavailable");
  return data;
}

export async function readPersonalSaveReceipt(
  requestId: string,
): Promise<{ ids: string[]; revision: string } | null> {
  const { data, error } = await supabase.rpc("read_personal_article_save_receipt_v1", {
    p_request_id: requestId,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function movePersonalMeaning(entryId: string, targetEntryId: string | null): Promise<void> {
  const {error} = await supabase.rpc("move_personal_meaning_v1", {p_entry: entryId, p_target: targetEntryId});
  if (error) throw new Error(error.message);
}

export function detachPersonalMeaning(entryId: string): Promise<void> {
  return movePersonalMeaning(entryId, null);
}

export type PersonalMoveTarget = {entryId:string; definitions:string[]};

export async function listPersonalMoveTargets(entryId: string): Promise<PersonalMoveTarget[]> {
  const {data,error} = await supabase.rpc("list_personal_move_targets_v1", {p_entry:entryId});
  if (error) throw new Error(error.message);
  return (data as {entry_id:string;definitions:string[]}[]).map(row => ({
    entryId: row.entry_id, definitions: row.definitions,
  }));
}
