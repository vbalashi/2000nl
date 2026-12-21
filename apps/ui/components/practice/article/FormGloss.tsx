import React from "react";
import type { PlatformLexicalVariantV2 as Variant } from "../../../../../packages/shared/types/platformV2";
import s from "./wordDetails.module.css";

export type FormSense = {ordinal: number | null; variants: Variant[]};

export function FormGloss({text, language}: {text?: string; language?: string}) {
  if (!text || !language || language === "off") return null;
  return <span lang={language} dir="auto" data-content-translation="true"
    data-translation-language={language} className={s.formGloss}>{text}</span>;
}

// Variants may list the same alternatives in different orders. A shared
// translation is valid only when every contributing sense agrees.
export function sharedGloss(variants: Variant[], language: string | undefined, slot: string, value?: string) {
  if (!language || !variants.length) return;
  const texts = variants.map(v => {
    if (v.gloss?.targetLanguageCode !== language) return;
    if (value === undefined) return slot === "label" ? v.gloss.label : v.gloss.note;
    const index = v.forms[slot]?.indexOf(value) ?? -1;
    return index < 0 || v.forms[slot]?.lastIndexOf(value) !== index ? undefined : v.gloss.forms[slot]?.[index];
  });
  return texts[0] && texts.every(text => text === texts[0]) ? texts[0] : undefined;
}

export function FormValues({values, slot, variants, language, senses}: {
  values?: string[]; slot: string; variants: Variant[]; language?: string; senses?: FormSense[];
}) {
  const pairs = values?.map(value => {
    const text = sharedGloss(variants, language, slot, value);
    if (text || !language || !senses || senses.length < 2) return {value, text};
    // Preserve the Library's meaning order. Never present one sense's
    // translation as universal when two senses share a spelling.
    const distinct = senses.map(({variants: group, ordinal}) => {
      const gloss = sharedGloss(group, language, slot, value);
      return gloss && ordinal != null ? `${ordinal}. ${gloss}` : null;
    });
    return {value, text: distinct.every(Boolean) ? distinct.join(" · ") : undefined};
  });
  if (!pairs?.some(pair => pair.text)) return <>{values?.join(", ")}</>;
  return <>{pairs.map(({value,text},i) => <span className={s.formPair} key={i}>
    {value}<FormGloss text={text} language={language}/>
  </span>)}</>;
}
