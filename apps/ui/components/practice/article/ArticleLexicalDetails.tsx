"use client";

import React from "react";
import { RelationTargets } from "./RelationTranslation";
import { localVariants, type LibraryFormScope } from "./libraryFormScope";
import { CompactArticle } from "./CompactArticle";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { buildMorphologyPracticePrompts } from "@/lib/training/morphologyPractice";
import type { PlatformLexicalRelationV2, PlatformWordDetailsV2 } from "../../../../../packages/shared/types/platformV2";

export type ExactLexicalRelationTarget = Required<Pick<
  PlatformLexicalRelationV2, "text" | "targetEntryId" | "targetHeadwordGroupId"
>>;

type Props = {
  library?: boolean;
  sharedForms?: LibraryFormScope;
  wordDetails?: PlatformWordDetailsV2;
  headword: string;
  meaning?: string | null;
  interfaceLanguage: OnboardingLanguage;
  contentLanguage?: string;
  translationLanguage?: string;
  translationVisible?: boolean;
  onFollowRelation?: (target: ExactLexicalRelationTarget) => void;
};

/** Details belong to the exact sense. Scope and exercise policy come from its projection. */
export function ArticleLexicalDetails({
  library,
  sharedForms,
  wordDetails,
  headword,
  meaning,
  interfaceLanguage,
  contentLanguage,
  translationLanguage,
  translationVisible,
  onFollowRelation,
}: Props) {
  const lexical = wordDetails?.lexical;
  if (!lexical) return null;
  const unitHeadword = lexical.unitHeadword ?? headword;
  const prompts = !library && contentLanguage ? buildMorphologyPracticePrompts({
    entryId: wordDetails.entryId,
    headword: unitHeadword,
    meaning,
    lexical,
  }) : [];
  return (
    <RelationTargets key={`relations-${wordDetails.entryId}`} relations={lexical.relations}
      contentLanguage={contentLanguage} translationLanguage={translationLanguage} visible={translationVisible}>
      <CompactArticle translationLanguage={translationVisible ? translationLanguage : undefined} prompts={prompts} lexical={{...lexical, variants: localVariants(lexical.variants, sharedForms)}}
        showLocalForms={library && !lexical.referenceOnly} onFollow={onFollowRelation}
        interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage}/>
    </RelationTargets>
  );
}
