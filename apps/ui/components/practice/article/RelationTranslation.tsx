"use client";

import React from "react";
import { fetchPlatformV2LibraryGroups } from "@/lib/platform/platformV2LibraryClient";
import type { PlatformLexicalRelationV2 } from "../../../../../packages/shared/types/platformV2";
import { ArticleTranslation } from "./ArticleContent";
import { emptyDefinitions, RelationDefinitions, relationKey } from "./ArticleLayout";

type Snapshot = {
  scope: string;
  definitions: Map<string, string>;
  translations: Map<string, string>;
};

const TranslationContext = React.createContext<{
  language?: string;
  visible?: boolean;
  translations?: ReadonlyMap<string, string>;
}>({});

type Props = {
  relations: PlatformLexicalRelationV2[];
  contentLanguage?: string;
  translationLanguage?: string;
  visible?: boolean;
  children: React.ReactNode;
};

/** Project only accessible, exact senses. No lookup by spelling or generation on a miss. */
export function RelationTargets({ relations, contentLanguage, translationLanguage, visible, children }: Props) {
  const provided = React.useContext(RelationDefinitions);
  const language = translationLanguage === "off" ? undefined : translationLanguage;
  const targets = React.useMemo(() => relations.flatMap(({ targetEntryId, targetHeadwordGroupId, kind, text, gloss }, index) => {
    if (!targetEntryId || !targetHeadwordGroupId) return [];
    const repeated = relations.some((other, i) => i !== index && other.kind === kind && other.text === text);
    return [{ entryId: targetEntryId, groupId: targetHeadwordGroupId, repeated, translated: !!gloss && gloss.targetLanguageCode === language }];
  }), [relations, language]);
  const scope = JSON.stringify([contentLanguage, language, targets]);
  const [snapshot, setSnapshot] = React.useState<Snapshot | null>(null);
  const current = snapshot?.scope === scope ? snapshot : null;
  const translate = Boolean(language && visible);
  // Keep the response when hiding translations, including the disambiguating definitions.
  const skip = !translate && current !== null;
  const request = React.useMemo(() => targets.filter(item => item.repeated || (translate && !item.translated)), [targets, translate]);

  React.useEffect(() => {
    if (skip || provided !== emptyDefinitions || !contentLanguage || !request.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    const ids = [...new Set(request.map(item => item.entryId))];
    async function read(contentLanguageCode: string) {
      const definitions = new Map<string, string>();
      const translations = new Map<string, string>();
      for (let offset = 0; offset < ids.length; offset += 25) {
        const groups = await fetchPlatformV2LibraryGroups({
          entryIds: ids.slice(offset, offset + 25), contentLanguageCode, signal,
          translationTargetLanguageCode: translate ? language : undefined,
        });
        if (signal.aborted) return;
        for (const group of groups) {
          for (const entry of group.entries) {
            if (entry.kind !== "sense-card" || entry.referenceOnly || !request.some(item =>
              item.entryId === entry.entryId && item.groupId === group.headwordGroupId)) continue;
            const key = relationKey(entry.entryId, group.headwordGroupId);
            const definition = entry.contentNodes.find(node =>
              node.kind === "definition" && node.contentNodeId === entry.summaryContentNodeId);
            if (definition) definitions.set(key, definition.text);
            const t = entry.translation;
            if (translate && t?.entryId === entry.entryId && t.targetLanguageCode === language &&
                t.status === "ready" && t.isFresh && t.text) {
              translations.set(key, [t.text, ...(t.alternativeTexts ?? [])].join(" · "));
            }
          }
        }
      }
      setSnapshot({ scope, definitions, translations });
    }
    // A revoked or missing target must leave the original relation and its note usable.
    void read(contentLanguage).catch(() => {
      if (!signal.aborted) setSnapshot(null);
    });
    return () => controller.abort();
  }, [skip, provided, contentLanguage, scope, request, translate, language]);

  return <RelationDefinitions.Provider value={current?.definitions ?? provided}>
    <TranslationContext.Provider value={{ language, visible, translations: current?.translations }}>
      {children}
    </TranslationContext.Provider>
  </RelationDefinitions.Provider>;
}

export function RelationTranslation({ entryId, groupId, gloss }: {
  entryId?: string; groupId?: string; gloss?: PlatformLexicalRelationV2["gloss"];
}) {
  const { language, visible, translations } = React.useContext(TranslationContext);
  const text = gloss && gloss.targetLanguageCode === language ? gloss.text
    : entryId && groupId ? translations?.get(relationKey(entryId, groupId)) : undefined;
  return text ? <ArticleTranslation language={language} visible={!!visible} text={text}/> : null;
}

export function RelationNoteTranslation({ gloss }: { gloss?: PlatformLexicalRelationV2["gloss"] }) {
  const { language, visible } = React.useContext(TranslationContext);
  return gloss?.note && gloss.targetLanguageCode === language
    ? <ArticleTranslation language={language} visible={!!visible} text={gloss.note}/>
    : null;
}
