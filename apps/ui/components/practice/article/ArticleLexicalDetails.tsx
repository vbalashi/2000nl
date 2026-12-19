"use client";

import React from "react";
import { getUiMessages } from "@/lib/uiMessages";
import { interfaceFormattingLocale } from "@/lib/i18n/registry";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import { MorphologyPractice } from "@/components/practice/morphology/MorphologyPractice";
import { buildMorphologyPracticePrompts, morphologySlotCopyKeys } from "@/lib/training/morphologyPractice";
import type { PlatformLexicalRelationV2, PlatformWordDetailsV2 } from "../../../../../packages/shared/types/platformV2";
import { PLATFORM_LEXICAL_FORM_SLOTS } from "../../../../../packages/shared/types/platformV2";
import reading from "./articleContent.module.css";
import styles from "./lexicalDetails.module.css";

export type ExactLexicalRelationTarget = Required<Pick<
  PlatformLexicalRelationV2, "text" | "targetEntryId" | "targetHeadwordGroupId"
>>;

type Props = {
  wordDetails?: PlatformWordDetailsV2;
  headword: string;
  meaning?: string | null;
  interfaceLanguage: OnboardingLanguage;
  contentLanguage?: string;
  onFollowRelation?: (target: ExactLexicalRelationTarget) => void;
};

/** Details belong to the exact sense. Scope and exercise policy come from its projection. */
export function ArticleLexicalDetails({
  wordDetails,
  headword,
  meaning,
  interfaceLanguage,
  contentLanguage,
  onFollowRelation,
}: Props) {
  const lexical = wordDetails?.lexical;
  if (!lexical) return null;
  const t = (key: string, values?: Record<string, string>) =>
    platformV2Message(interfaceLanguage, `features.dictionaryMorphology.${key}`, values);
  const unitHeadword = lexical.unitHeadword ?? headword;
  const prompts = contentLanguage ? buildMorphologyPracticePrompts({
    entryId: wordDetails.entryId,
    headword: unitHeadword,
    meaning,
    lexical,
  }) : [];
  const variants = lexical.variants.flatMap(variant => {
    const forms = PLATFORM_LEXICAL_FORM_SLOTS.flatMap(slot => {
      const values = variant.forms[slot];
      return values?.length ? [{ slot, values }] : [];
    });
    const excluded = variant.excludedExercises.flatMap(exercise => {
      if (!Object.hasOwn(morphologySlotCopyKeys, exercise)) return [];
      return [t(`slots.${morphologySlotCopyKeys[exercise as keyof typeof morphologySlotCopyKeys]}`)];
    });
    return forms.length || variant.label || variant.note || excluded.length
      ? [{ ...variant, forms, excluded }]
      : [];
  });
  const relationLabel = (kind: string) => {
    const copy = getUiMessages(interfaceLanguage).wordDetails;
    return kind === "synonym" ? copy.synonyms : kind === "antonym" ? copy.antonyms : null;
  };

  return <>
    {contentLanguage && prompts.length > 0 && <MorphologyPractice
      key={wordDetails.entryId}
      prompts={prompts}
      interfaceLanguage={interfaceLanguage}
      languageCode={contentLanguage}
    />}
    {variants.length > 0 && <details className={reading.contentSection} data-lexical-variants>
      <summary className={styles.toggle}>{t("variants")}</summary>
      <ul className={styles.variants}>
        {variants.map(variant => <li key={variant.condition} data-lexical-condition={variant.condition}>
          {variant.label && <p className={styles.condition}>
            <span className="sr-only">{t("condition", { condition: variant.label })}</span>
            <span aria-hidden="true" lang={contentLanguage} dir="auto">{variant.label}</span>
          </p>}
          {variant.forms.length > 0 && <dl className={styles.forms}>
            {variant.forms.map(({ slot, values }) => <div key={slot} data-lexical-form={slot}>
              <dt>{t(`slots.${morphologySlotCopyKeys[slot]}`)}</dt>
              <dd lang={contentLanguage} dir="auto">{values.join(" · ")}</dd>
            </div>)}
          </dl>}
          {variant.note && <p className={reading.explanation} lang={contentLanguage} dir="auto">{variant.note}</p>}
          {variant.excluded.length > 0 && <p className={reading.explanation}>
            {t("excludedExercises", { exercises: new Intl.ListFormat(interfaceFormattingLocale(interfaceLanguage)).format(variant.excluded) })}
          </p>}
        </li>)}
      </ul>
    </details>}
    {Boolean(lexical.components?.length) && <section className={reading.contentSection} data-lexical-components>
      <h3>{t("components")}</h3>
      <p className={reading.usagePattern} lang={contentLanguage} dir="auto">{lexical.components?.join(" · ")}</p>
    </section>}
    {lexical.relations.length > 0 && <section className={reading.contentSection} data-lexical-relations>
      <h3>{t("references")}</h3>
      <ul className={styles.relations}>
        {lexical.relations.map((relation, index) => {
          const { kind, text, targetEntryId, targetHeadwordGroupId, note } = relation;
          const label = relationLabel(kind);
          const relationText = <span lang={contentLanguage} dir="auto">{text}</span>;
          return <li key={`${kind}:${text}:${index}`} data-lexical-relation={kind}>
            {label && <span className={styles.relationKind}>{label}</span>}
            {targetEntryId && targetHeadwordGroupId && onFollowRelation
              ? <button className={styles.relationLink} type="button" onClick={() =>
                  onFollowRelation({ text, targetEntryId, targetHeadwordGroupId })}>{relationText}</button>
              : relationText}
            {note && <p className={reading.explanation} lang={contentLanguage} dir="auto">{note}</p>}
          </li>;
        })}
      </ul>
    </section>}
  </>;
}
