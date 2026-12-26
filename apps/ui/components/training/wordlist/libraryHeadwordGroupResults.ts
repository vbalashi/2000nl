import type { PlatformHeadwordGroupV2 } from "../../../../../packages/shared/types/platformV2";

export type LibraryHeadwordGroupResult = {
  headwordGroupId: string;
  headword: string;
  homographNumber?: number;
  dictionaryLabel: string;
  partOfSpeechLabels: string[];
  meaningCount: number;
  referenceCount?: number;
  selectedEntryId: string;
  matchingSenseIds?: string[];
  matchedForm?: string;
  group: PlatformHeadwordGroupV2;
};

export function buildLibraryHeadwordGroupResults(
  groups: PlatformHeadwordGroupV2[],
  matchingEntryIds?: readonly string[],
): LibraryHeadwordGroupResult[] {
  const results = new Map<string, LibraryHeadwordGroupResult>();
  const matchingIds = matchingEntryIds ? new Set(matchingEntryIds) : null;

  for (const group of groups) {
    if (results.has(group.headwordGroupId)) continue;

    const partOfSpeechLabels = Array.from(
      new Set(
        group.entries.flatMap((entry) =>
          entry.kind === "sense-card" && entry.partOfSpeech?.sourceValue
            ? [entry.partOfSpeech.sourceValue]
            : [],
        ),
      ),
    );
    const matches = group.entries.filter((entry) => !matchingIds || matchingIds.has(
      entry.kind === "sense-card" ? entry.entryId : entry.crossReferenceId,
    ));
    const preferred = (kind?: "exact-headword" | "lemma-or-inflection") => {
      const candidates = kind ? matches.filter(entry => entry.matchEvidence?.kind === kind) : matches;
      return candidates.find(entry => entry.kind === "sense-card") ?? candidates[0];
    };
    const representative = preferred("exact-headword") ?? preferred("lemma-or-inflection") ?? preferred();
    const references = group.entries.filter(entry => entry.kind === "cross-reference");
    if (!representative) continue;
    const selectedEntryId = representative.kind === "sense-card" ? representative.entryId : representative.crossReferenceId;

    results.set(group.headwordGroupId, {
      headwordGroupId: group.headwordGroupId,
      headword: group.header.text,
      ...(group.header.homographNumber
        ? { homographNumber: group.header.homographNumber }
        : {}),
      dictionaryLabel: group.dictionary.displayName,
      partOfSpeechLabels,
      meaningCount: group.senseCount,
      selectedEntryId,
      matchingSenseIds:matches.flatMap(entry => entry.kind === "sense-card" ? [entry.entryId] : []),
      ...(representative.matchEvidence?.kind === "lemma-or-inflection"
        ? { matchedForm: representative.matchEvidence.text }
        : {}),
      ...(group.senseCount === 0 ? { referenceCount: references.length } : {}),
      group,
    });
  }

  return Array.from(results.values());
}
