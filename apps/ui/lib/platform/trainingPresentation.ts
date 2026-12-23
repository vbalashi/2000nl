import type {
  PlatformLookupV2Response,
  PlatformSenseCardEntryV2,
} from "../../../../packages/shared/types/platformV2";
import type { AuthenticatedSupabase } from "./serverSupabase";
import { asRecord } from "./platformApiContracts";

// Resolve material independently of the canonical card. A current-card permit
// on that card must never function as authority to read a second dictionary.
export class TrainingMaterialUnavailable extends Error {}

export async function attachTrainingPresentation(
  auth: AuthenticatedSupabase,
  entry: PlatformSenseCardEntryV2,
  dictionaryId: string,
  read: (id: string) => Promise<PlatformLookupV2Response | null>,
) {
  const card = entry.card;
  if (auth.principal.authKind !== "first_party" || !card ||
      !["word-to-definition", "definition-to-word"].includes(card.cardTypeId) ||
      card.stateRevision === "untracked" || entry.referenceOnly) return;
  const resolve = async () => {
    const { data, error } = await auth.supabase.rpc("training_presentation", {
      p_user_id: auth.user.id,
      p_entry_id: entry.entryId,
      p_card_type_id: card.cardTypeId,
      p_state_revision: card.stateRevision,
    });
    if (error) throw new TrainingMaterialUnavailable();
    return asRecord(data);
  };
  const canonical = (binding: Record<string, unknown>) => {
    if (binding.entryId === entry.entryId && binding.dictionaryId === dictionaryId &&
      entry.sourceVersion && binding.sourceVersion === entry.sourceVersion && typeof binding.dictionaryName === "string") {
      entry.trainingDictionaryName = binding.dictionaryName;
      bindActions(entry, entry.entryId);
      return true;
    }
    return false;
  };
  const binding = await resolve();
  if (canonical(binding)) return;
  if (typeof binding.entryId !== "string" || binding.entryId === entry.entryId ||
      typeof binding.dictionaryId !== "string" || !Number.isSafeInteger(binding.sourceVersion)) return;
  const payload = await read(binding.entryId).catch(() => null);
  const group = payload?.groups.find(candidate =>
    candidate.dictionary.dictionaryId === binding.dictionaryId &&
    candidate.entries.some(item => item.kind === "sense-card" && item.entryId === binding.entryId));
  const source = group?.entries.find(item => item.kind === "sense-card" && item.entryId === binding.entryId);

  // Access, scheduling and content can change during the separate article read.
  const current = await resolve();
  if (!current.entryId || canonical(current)) return;
  if (!group || source?.kind !== "sense-card" || source.referenceOnly ||
      !source.sourceVersion || source.sourceVersion !== binding.sourceVersion ||
      current.entryId !== binding.entryId || current.dictionaryId !== binding.dictionaryId ||
      current.sourceVersion !== source.sourceVersion) throw new TrainingMaterialUnavailable();
  const definitions = new Set(source.contentNodes.filter(node =>
    node.kind === "definition" && !node.parentContentNodeId && node.text.trim()).map(node => node.contentNodeId));
  if (!definitions.size) throw new TrainingMaterialUnavailable();
  entry.trainingPresentation = {
    entryId: source.entryId,
    dictionaryId: group.dictionary.dictionaryId,
    dictionaryName: group.dictionary.displayName,
    sourceVersion: source.sourceVersion,
    contentNodes: source.contentNodes.filter(node =>
      definitions.has(node.contentNodeId) ||
      (node.kind === "example" && (!node.parentContentNodeId || definitions.has(node.parentContentNodeId)))),
    ...(source.illustration ? { illustration: source.illustration } : {}),
  };
  bindActions(entry, source.entryId);
}

function bindActions(entry: PlatformSenseCardEntryV2, displayedEntryId: string) {
  for (const action of entry.capabilities) {
    if (action.actionId === "review-card" || action.actionId === "start-learning" ||
        action.actionId === "mark-known") {
      action.target = { ...action.target, displayedEntryId };
    }
  }
}
