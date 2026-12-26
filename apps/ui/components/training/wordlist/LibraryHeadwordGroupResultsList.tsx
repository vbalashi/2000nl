"use client";
import {getUiMessages} from "@/lib/uiMessages";

import React from "react";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import {
  LibraryResultList,
  LibraryResultRow,
} from "@/components/practice/library/LibraryResultList";
import {Check, CheckCheck} from "lucide-react";
import { onPlatformV2CardStateChanged } from "@/lib/platform/platformV2CardStateChanges";
import { readMeaningKnowledge } from "@/lib/platform/wordsKnownClient";
import bulk from "./wordsBulk.module.css";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import type { LibraryHeadwordGroupResult } from "./libraryHeadwordGroupResults";

type Props = {
  interfaceLanguage?: OnboardingLanguage;
  userId?:string;
  languageCode?:string;
  moreAvailable?:boolean;
  knownOnly?: boolean;
  appearance?: "plain" | "framed";
  pinnedEntryIds?:string[];
  results: LibraryHeadwordGroupResult[];
  selectedHeadwordGroupId: string | null;
  onSelect: (result: LibraryHeadwordGroupResult) => void;
  bulkSelected?: ReadonlySet<string>;
  bulkLocked?: boolean;
  bulkAll?: boolean;
  bulkExcludedCount?: number;
  onBulkSelect?: (id:string, selected:boolean) => void;
};

function coreVocabularyLabel(
  result: LibraryHeadwordGroupResult,
  language: OnboardingLanguage,
) {
  const indicator = result.group.indicators.find(
    (item) => item.indicatorId === "core-vocabulary",
  );
  return indicator ? platformV2Message(language, indicator.messageKey) : null;
}

export function LibraryHeadwordGroupResultsList({
  results,pinnedEntryIds,userId,languageCode,moreAvailable,knownOnly,
  appearance,
  interfaceLanguage = "nl",
  selectedHeadwordGroupId,
  onSelect, bulkSelected, bulkLocked, bulkAll, bulkExcludedCount, onBulkSelect,
}: Props) {
  const [revision, refresh] = React.useReducer(value => value + 1, 0);
  const [snapshot, setSnapshot] = React.useState<{key:string; known:Set<string>}>();
  const entries = JSON.stringify(results.flatMap(result => result.matchingSenseIds ?? []));
  const key = JSON.stringify([userId,languageCode,entries,revision]);
  React.useEffect(() => {
    if (!userId || !languageCode || entries === "[]") return;
    const controller = new AbortController();
    const unsubscribe = onPlatformV2CardStateChanged((_, changed) => { if (changed) refresh(); });
    void readMeaningKnowledge(userId,JSON.parse(entries),languageCode,controller.signal).then(statuses => {
      if (!controller.signal.aborted) setSnapshot({key,known:new Set([...statuses].filter(([,state]) => state.known).map(([id]) => id))});
    }).catch(() => { if (!controller.signal.aborted) setSnapshot(undefined); });
    return () => { controller.abort(); unsubscribe(); };
  },[userId,languageCode,entries,key]);
  const known = snapshot?.key === key ? snapshot.known : undefined;
  // A continuation can split a multi-meaning article. Wait until we know all
  // matching siblings unless the server already limited matches to Known.
  // Never count or claim knowledge of unrelated senses in the same article.
  const isKnown = (row:LibraryHeadwordGroupResult) => Boolean(known && row.matchingSenseIds?.length &&
    (knownOnly || !moreAvailable || row.matchingSenseIds.length === row.meaningCount) && row.matchingSenseIds.every(id => known.has(id)));
  return (
      <div className={theme.theme} data-colour-mode="app">
        <LibraryResultList
          language={interfaceLanguage}
          appearance={appearance}
          hasDetail={Boolean(selectedHeadwordGroupId)}
          showSource={
            results.some(result => result.group.dictionary.isOwnPersonal) || new Set(
              results.map((result) => result.group.dictionary.dictionaryId),
            ).size > 1
          }
        >
          {results.filter(result=>!pinnedEntryIds || !result.group.entries.some(item=>item.kind==="sense-card" && pinnedEntryIds.includes(item.entryId))).map((result) => (
            <div
              key={result.headwordGroupId}
              data-testid="library-headword-group-row"
              className={onBulkSelect ? bulk.row : undefined}
            >
              <LibraryResultRow
                testId={`library-headword-group-${result.headwordGroupId}`}
                headword={result.headword}
                article={result.group.header.article}
                parts={result.partOfSpeechLabels}
                source={result.dictionaryLabel}
                core={result.group.header.personalKind === "expression" ? getUiMessages(interfaceLanguage).article.expression : coreVocabularyLabel(result, interfaceLanguage)}
                status={isKnown(result) ? <span className={bulk.known}><CheckCheck size={15} aria-hidden="true"/>{getUiMessages(interfaceLanguage).article.known}</span> : undefined}
                meaningCount={knownOnly ? result.matchingSenseIds?.length ?? result.meaningCount : result.meaningCount}
                referenceCount={result.referenceCount}
                matchedForm={result.matchedForm}
                homographNumber={result.homographNumber}
                contentLanguage={result.group.dictionary.sourceLanguageCode}
                language={interfaceLanguage}
                selected={onBulkSelect ? Boolean(bulkSelected?.has(result.headwordGroupId)) : result.headwordGroupId === selectedHeadwordGroupId}
                disabled={Boolean(onBulkSelect && (bulkLocked || result.meaningCount===0 || (bulkAll ? Boolean(bulkSelected?.has(result.headwordGroupId)) && (bulkExcludedCount ?? 0)>=200 : !bulkSelected?.has(result.headwordGroupId) && (bulkSelected?.size ?? 0)>=200)))}
                onSelect={() => onBulkSelect ? onBulkSelect(result.headwordGroupId,!bulkSelected?.has(result.headwordGroupId)) : onSelect(result)}
              />
              {onBulkSelect && <span className={bulk.mark} aria-hidden="true">
                {bulkSelected?.has(result.headwordGroupId) && <Check size={13}/>}
              </span>}
            </div>
          ))}
        </LibraryResultList>
      </div>
    );
}
