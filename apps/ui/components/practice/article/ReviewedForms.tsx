import React from "react";
import type {PlatformFormDisplayV2, PlatformLexicalVariantV2} from "../../../../../packages/shared/types/platformV2";
import {FormGloss, sharedGloss} from "./FormGloss";
import s from "./wordDetails.module.css";

type Props = {
  display: PlatformFormDisplayV2;
  variants: PlatformLexicalVariantV2[];
  interfaceLanguage: string;
  contentLanguage?: string;
  translationLanguage?: string;
  part?: "summary" | "body";
};

export function ReviewedForms({display, variants, part, interfaceLanguage, contentLanguage, translationLanguage}: Props) {
  const captions = interfaceLanguage === display.language;
  const repeatedLabel = display.heading && display.rows.length > 1 &&
    display.rows.every(row => row.label === display.rows[0].label);
  const localGloss = translationLanguage === display.language;
  const rows = part === "summary" ? display.rows.slice(0, 2)
    : part === "body" ? display.rows.slice(2) : display.rows;
  const compact = !part || part === "summary";
  const showContext = part !== "summary" || display.rows.length <= 2;
  return <span className={s.reviewed} data-form-display={part ?? "sense"} lang={captions ? display.language : contentLanguage}>
    {captions && compact && display.heading && <span className={s.reviewHeading}>{display.heading}</span>}
    {rows.map(row => {
      const gloss = sharedGloss(variants, translationLanguage, "forms", row.form)
        ?? (localGloss && variants.length === 1 ? row.translation : undefined);
      return <span className={s.reviewRow} data-reviewed-form={row.form} key={row.form}>
        {captions && !repeatedLabel && <span className={s.reviewLabel}>{row.label}</span>}
        <span className={s.formLine} lang={contentLanguage} dir="auto">
          {row.form}<FormGloss language={translationLanguage} text={gloss}/>
        </span>
        {captions && row.usage && <span className={s.reviewContext}>{row.usage}</span>}
        {row.pattern && <span className={s.reviewPattern} lang={contentLanguage}>{row.pattern}</span>}
      </span>;
    })}
    {captions && showContext && display.hint && <span className={s.reviewContext}>{display.hint}</span>}
    {showContext && display.example && <span className={s.reviewExample} lang={contentLanguage}>
      {display.example}
      {localGloss && <FormGloss text={display.exampleTranslation} language={translationLanguage}/>}
    </span>}
  </span>;
}
