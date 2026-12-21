import {ReviewedForms} from "./ReviewedForms";
import React from "react";
import {SegmentedControl} from "../ui/SegmentedControl";
import type {PlatformLexicalVariantV2 as Variant} from "../../../../../packages/shared/types/platformV2";
import {type FormSense, needsFormSense, FormGloss, FormValues, sharedGloss} from "./FormGloss";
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
  senses: FormSense[];
  senseId?: string | null;
  onSenseChange: (id: string) => void;
  translationLanguage?: string;
  headword: string;
  interfaceLanguage: OnboardingLanguage;
  contentLanguage?: string;
  part: "summary" | "body";
  open: boolean;
  onToggle: () => void;
  id: string;
};

export function UsageExamples({values, language, variants, translationLanguage}: {
  values: string[]; language?: string; variants: Variant[]; translationLanguage?: string;
}) {
  if (!values.length) return null;
  return <ul className={s.usageExamples} lang={language} dir="auto">
    {values.map((value,i) => <li className={s.formLine} key={i}><FormValues values={[value]} slot="forms" variants={variants} language={translationLanguage}/></li>)}
  </ul>;
}

export function LibraryWordForms({senses, senseId, onSenseChange, translationLanguage, scope, headword, interfaceLanguage, contentLanguage, part, open, onToggle, id}: Props) {
  const selected = needsFormSense(senses, scope.forms, translationLanguage)
    ? senses.find(s => s.id === senseId) ?? senses[0] : undefined;
  const variants = selected?.variants ?? senses.flatMap(sense => sense.variants);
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
  const value = (k: keyof typeof morphologySlotCopyKeys) =>
    <FormValues values={forms[k]} slot={k} variants={variants} language={k === "auxiliary" ? undefined : translationLanguage}/>;
  const display = scope.display;
  const hasDetails = (display ? display.rows.length > 2 : more.length > 0) || !!selected;
  if (display && (part === "summary" || !selected)) {
    const line = <ReviewedForms {...{display,variants,part,interfaceLanguage,contentLanguage}}
      translationLanguage={selected ? undefined : translationLanguage}/>;
    if (part === "summary") return <WordFormsSummary {...{headword,interfaceLanguage,open,onToggle,id,hasDetails,line}}/>;
    return hasDetails ? <SenseCardReveal open={open}>
      <div id={id} inert={!open} aria-hidden={!open} className={s.expandedForms}>{line}</div>
    </SenseCardReveal> : null;
  }
  if (usage) {
    if (part === "summary" || !usage.examples.length) return null;
    return <div className={s.expandedForms} data-lexical-form="forms">
      <div className={s.formKind}>{label("forms")}</div>
      <UsageExamples variants={variants} translationLanguage={translationLanguage}
        values={usage.examples} language={contentLanguage}/>
    </div>;
  }
  if (part === "summary") {
    const line =
      <span className={s.formItems}>{lead.map(k =>
        <span key={k} className={s.formItem} data-lexical-form={k}>
          <span className={s.formKind}>{label(k)}</span>
          <span className={s.formLine} lang={contentLanguage} dir="auto">{selected ? forms[k]?.join(", ") : value(k)}</span>
        </span>)}</span>;
    return <WordFormsSummary {...{headword,interfaceLanguage,open,onToggle,id,hasDetails,line}}/>;
  }
  if (!hasDetails) return null;
  // Only arrange attested Dutch slots. The source supplies a single past
  // form for all singular persons, so share its cell rather than inflecting it.
  const persons = ["present_ik", "present_jij", "present_hij", "present_wij"] as const;
  const conjugation = contentLanguage === "nl" && persons.every(k => more.includes(k)) &&
    !!forms.past_singular && more.includes("past_plural");
  const remaining = conjugation ? more.filter(k =>
    !persons.some(person => person === k) && k !== "past_plural" && k !== "past_singular") : more;
  if (selected) {
    const order = conjugation ? [...persons, "past_singular" as const, "past_plural" as const,
      ...keys.filter(k => !persons.some(p => p === k) && !["past_singular","past_plural"].includes(k))] : [...lead,...more];
    const title = formatUiMessage(conjugation ? ui.wordDetails.verbForms : ui.wordDetails.formsOf, {word:headword});
    return <SenseCardReveal open={open}><div id={id} inert={!open} aria-hidden={!open} className={s.expandedForms}>
      <div className={s.formPanel}>
        <div className={s.formTabs}>
          <SegmentedControl standard label={getInterfaceCatalog(interfaceLanguage).senseCard.sections.meaning}>
            {senses.map((sense,index) => <button type="button" key={sense.id}
              aria-pressed={selected.id === sense.id} aria-controls={id+"-rows"}
              onClick={()=>onSenseChange(sense.id)}
              onKeyDown={event=>{
                const next = event.key === "ArrowRight" ? index+1 : event.key === "ArrowLeft" ? index-1
                  : event.key === "Home" ? 0 : event.key === "End" ? senses.length-1 : null;
                if (next === null) return;
                event.preventDefault();
                const target = (next+senses.length)%senses.length;
                event.currentTarget.parentElement?.querySelectorAll("button")[target]?.focus();
                onSenseChange(senses[target].id);
              }}>
              {sense.ordinal ?? index+1} {sense.label && <bdi lang={translationLanguage}>{sense.label}</bdi>}
            </button>)}
          </SegmentedControl>
        </div>
        <table className={s.lexicalRows} id={id+"-rows"} aria-label={title}>
          <tbody>{order.map(k => forms[k]?.map((source,index) =>
            <tr key={k+index} data-lexical-form={k}>
              <th scope="row">{display?.language === interfaceLanguage ? display.rows[index].label : (conjugation && k.startsWith("present_") ? k.slice(8) : label(k))}</th>
              <td className={s.formLine} lang={contentLanguage} dir="auto">{source}</td>
              <td>{k !== "auxiliary" && <FormGloss language={translationLanguage} text={sharedGloss(variants,translationLanguage,k,source)}/>}</td>
            </tr>))}</tbody>
        </table>
      </div>
    </div></SenseCardReveal>;
  }
  return <SenseCardReveal open={open}><div id={id} inert={!open} aria-hidden={!open} className={s.expandedForms}>
      {conjugation && <table className={s.conjugation} aria-label={formatUiMessage(ui.wordDetails.verbForms,{word:headword})}>
        <thead><tr><th scope="col">{ui.wordDetails.person}</th>
          <th scope="col">{ui.wordDetails.forms.Present}</th><th scope="col">{ui.wordDetails.forms.Past}</th>
        </tr></thead>
        <tbody>{persons.map((k, i) => <tr key={k}>
          <th className={s.formLine} lang="nl" scope="row">{k.slice("present_".length)}</th>
          <td className={s.formLine} lang="nl" data-lexical-form={k}>{value(k)}</td>
          {i === 0 && <td className={s.formLine} lang="nl" rowSpan={3}>{value("past_singular")}</td>}
          {i === 3 && <td className={s.formLine} lang="nl" data-lexical-form="past_plural">{value("past_plural")}</td>}
        </tr>)}</tbody>
      </table>}
      {remaining.length > 0 && <table className={s.lexicalRows} aria-label={formatUiMessage(ui.wordDetails.formsOf, {word: headword})}><tbody>{remaining.map(k =>
      <tr key={k} data-lexical-form={k}>
        <th scope="row">{label(k)}</th>
        <td className={s.formLine} lang={contentLanguage} dir="auto">{value(k)}</td>
      </tr>)}</tbody></table>}
  </div></SenseCardReveal>;
}
