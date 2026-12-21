import React from "react";
import {formatUiMessage, getUiMessages} from "@/lib/uiMessages";
import type {OnboardingLanguage} from "@/lib/onboardingI18n";
import {getInterfaceCatalog} from "@/lib/i18n/catalog";
import {morphologySlotCopyKeys} from "@/lib/training/morphologyPractice";
import {SenseCardReveal} from "@/components/training/SenseCardChrome";
import {WordFormsSummary} from "./ArticleWordDetails";
import type {LibraryFormScope} from "./libraryFormScope";
import s from "./wordDetails.module.css";

type Props = {
  scope: LibraryFormScope;
  headword: string;
  interfaceLanguage: OnboardingLanguage;
  contentLanguage?: string;
  part: "summary" | "body";
  open: boolean;
  onToggle: () => void;
  id: string;
};

export function UsageExamples({values, language}: {values: string[]; language?: string}) {
  if (!values.length) return null;
  return <ul className={s.usageExamples} lang={language} dir="auto">
    {values.map((value,i) => <li className={s.formLine} key={i}>{value}</li>)}
  </ul>;
}

export function LibraryWordForms({scope, headword, interfaceLanguage, contentLanguage, part, open, onToggle, id}: Props) {
  const {forms, usage} = scope;
  const copy = getInterfaceCatalog(interfaceLanguage).features.dictionaryMorphology;
  const ui = getUiMessages(interfaceLanguage);
  const keys = Object.keys(forms) as (keyof typeof morphologySlotCopyKeys)[];
  const priority = ["plural", "diminutive", "comparative", "superlative", "past_singular", "past_participle"];
  const preferred = keys.filter(k => priority.includes(k));
  const lead = (preferred.length ? preferred : keys).slice(0, 2);
  const more = keys.filter(k => !lead.includes(k));
  const label = (k: keyof typeof morphologySlotCopyKeys) => {
    const key = morphologySlotCopyKeys[k];
    return key === "pastSingular" || key === "pastPlural" || key === "pastParticiple"
      ? copy.shortSlots[key] : copy.slots[key];
  };
  const hasDetails = !!usage || more.length > 0;
  if (part === "summary") {
    const line = usage ? <span>{ui.article.usage}</span> :
      <span className={s.formItems}>{lead.map(k =>
        <span key={k} className={s.formItem} data-lexical-form={k}>
          <span className={s.formKind}>{label(k)}</span>
          <span className={s.formLine} lang={contentLanguage} dir="auto">{forms[k]?.join(", ")}</span>
        </span>)}</span>;
    return <WordFormsSummary {...{headword,interfaceLanguage,open,onToggle,id,hasDetails,line}}/>;
  }
  if (!hasDetails) return null;
  return <SenseCardReveal open={open}><div id={id} inert={!open} aria-hidden={!open} className={s.expandedForms}>
    {usage ? <div className={s.usageBlock} lang={contentLanguage} dir="auto">
      {usage.note && <p>{usage.note}</p>}
      <UsageExamples values={usage.examples} language={contentLanguage}/>
      {usage.label && <p>{usage.label}</p>}
    </div> : <table className={s.lexicalRows} aria-label={formatUiMessage(ui.wordDetails.formsOf, {word: headword})}><tbody>{more.map(k =>
      <tr key={k} data-lexical-form={k}>
        <th scope="row">{label(k)}</th>
        <td className={s.formLine} lang={contentLanguage} dir="auto">{forms[k]?.join(", ")}</td>
      </tr>)}</tbody></table>}
  </div></SenseCardReveal>;
}
