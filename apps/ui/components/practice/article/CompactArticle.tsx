"use client";
import React from "react";
import { ArrowLeftRight, ArrowUpRight, ChevronDown, GitCompareArrows, Link2, List, Quote, BookOpen, Table2 } from "lucide-react";
import {
  PLATFORM_LEXICAL_FORM_SLOTS,
  type PlatformLexicalDetailsV2,
  type PlatformLexicalRelationV2,
} from "../../../../../packages/shared/types/platformV2";
import { SenseCardReveal } from "@/components/training/SenseCardChrome";
import { ReviewedForms } from "./ReviewedForms";
import { UsageExamples } from "./LibraryWordForms";
import { MorphologyPractice } from "../morphology/MorphologyPractice";
import { morphologySlotCopyKeys, type MorphologyPracticePrompt } from "@/lib/training/morphologyPractice";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import { getUiMessages } from "@/lib/uiMessages";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { ExactLexicalRelationTarget } from "./ArticleLexicalDetails";
import { RelationDefinitions, RelationOrdinals, relationKey } from "./ArticleLayout";
import { FormGloss, FormValues, sharedGloss } from "./FormGloss";
import { RelationNoteTranslation, RelationTranslation } from "./RelationTranslation";
import reading from "./articleContent.module.css";
import details from "./wordDetails.module.css";
import lexicalStyles from "./lexicalDetails.module.css";
import s from "./compactArticle.module.css";

function Disclosure({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  return (
    <>
      <button
        className={`${s.toggle} ${lexicalStyles.toggle}`}
        type="button"
        aria-controls={id}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {title}
        <ChevronDown size={16} aria-hidden />
      </button>
      <SenseCardReveal open={open}>
        <div id={id}>{children}</div>
      </SenseCardReveal>
    </>
  );
}

// Keep a complete reading cue visible. Never hide a short final sentence.
function presentation(relation: PlatformLexicalRelationV2, exactDefinition?: string) {
  let comment = relation.note?.trim() ?? "";
  let definition = exactDefinition?.trim();
  const paragraphs = comment.split(/\r?\n+/);
  if (!relation.targetEntryId && paragraphs.length === 2) {
    definition = paragraphs[1].trim();
    comment = paragraphs[0].trim();
  }
  if (comment === definition) comment = "";
  if (comment.length > 95) {
    if (definition) return { definition, preview: "", extra: comment };
    const end = comment.search(/[.!?]\s/u) + 1;
    if (end && comment.length - end > 55)
      return { definition, preview: comment.slice(0, end), extra: comment.slice(end).trim() };
  }
  return { definition, preview: comment, extra: "" };
}

function relationSection(kind: string) {
  switch (kind) {
    case "compare":
    case "sense":
    case "confusable":
      return "compare";
    case "synonym":
    case "antonym":
    case "phrase":
    case "usage":
      return kind;
    default:
      return "other";
  }
}

export function CompactArticle({
  prompts = [],
  showLocalForms = false,
  translationLanguage,
  lexical,
  onFollow,
  interfaceLanguage,
  contentLanguage,
}: {
  showLocalForms?: boolean;
  translationLanguage?: string;
  prompts?: readonly MorphologyPracticePrompt[];
  lexical: PlatformLexicalDetailsV2;
  onFollow?: (target: ExactLexicalRelationTarget) => void;
  interfaceLanguage: OnboardingLanguage;
  contentLanguage?: string;
}) {
  const copy = getUiMessages(interfaceLanguage);
  const t = (key: string, values?: Record<string, string>) =>
    platformV2Message(interfaceLanguage, "features.dictionaryMorphology." + key, values);
  const groups = [
    ["compare", platformV2Message(interfaceLanguage, "features.personalAssistant.compare"), GitCompareArrows],
    ["synonym", copy.wordDetails.synonyms, Link2],
    ["antonym", copy.wordDetails.antonyms, ArrowLeftRight],
    ["phrase", copy.article.expressions, Quote],
    ["usage", copy.article.usage, List],
    ["other", t("references"), BookOpen],
  ] as const;
  const definitions = React.useContext(RelationDefinitions);
  const ordinals = React.useContext(RelationOrdinals);
  const [open, setOpen] = React.useState<number[]>([]);
  const id = React.useId();
  const items = lexical.relations.map((r, i) => {
    const duplicate = lexical.relations.some(
      (other) => other !== r && other.kind === r.kind && other.text === r.text,
    );
    const exact =
      duplicate && r.targetEntryId && r.targetHeadwordGroupId ? definitions.get(relationKey(r.targetEntryId, r.targetHeadwordGroupId)) : undefined;
    const ordinal = r.targetEntryId && r.targetHeadwordGroupId
      ? ordinals.get(relationKey(r.targetEntryId, r.targetHeadwordGroupId)) : undefined;
    return { ...r, i, duplicate, ordinal, section: relationSection(r.kind), ...presentation(r, exact) };
  });
  const firstGroup = groups.find(([kind]) => items.some(item => item.section === kind))?.[0];
  const notes = items.filter((item) => item.extra).map((item) => item.i);
  const all = notes.every((i) => open.includes(i));
  const variants = lexical.variants.filter(
    (v) =>
      v.label ||
      v.note ||
      Object.values(v.forms).some((values) => values?.length) ||
      v.excludedExercises.length,
  );
  const fields = Array.from(
    new Set([...PLATFORM_LEXICAL_FORM_SLOTS, ...variants.flatMap((v) => Object.keys(v.forms))]),
  );
  const shared = fields.filter(
    (k) =>
      variants[0]?.forms[k]?.length &&
      variants.every((v) => JSON.stringify(v.forms[k]) === JSON.stringify(variants[0].forms[k])),
  );
  const [formsOpen, setFormsOpen] = React.useState(false);
  const [practiceOpen, setPracticeOpen] = React.useState(false);
  const practicing = !!contentLanguage && prompts.length > 0 && practiceOpen;
  const single = variants.length === 1 ? variants[0] : undefined;
  const auxiliaryCue = single?.label && single.forms.auxiliary?.length ? single : null;
  const reviewed = single?.formDisplay;
  const inlineFields = showLocalForms && single && !auxiliaryCue && shared.length <= 2
    && !shared.includes("forms") ? shared : [];
  const tableFields = shared.filter(key => !(reviewed && key === "forms") && !inlineFields.includes(key) && (!auxiliaryCue || key !== "auxiliary"));
  const canExpand = !!(tableFields.length || !auxiliaryCue || single?.note || single?.excludedExercises.length);
  // Library already displays shared forms under the headword. An editorial
  // label alone must not create another collapsible section on each sense.
  const hasDisclosure = variants.length > 1 || tableFields.length > 0 || !!auxiliaryCue ||
    (!showLocalForms && !!(single?.label || single?.note || single?.excludedExercises.length));
  const formTitle = variants.some(v => Object.entries(v.forms).some(([k, values]) => k !== "forms" && !inlineFields.includes(k) && values?.length))
    ? t("variants") : copy.article.usage;
  const alternatives = fields.filter((k) => !shared.includes(k));
  function slotLabel(k: string) {
    return Object.hasOwn(morphologySlotCopyKeys, k)
      ? t("slots." + morphologySlotCopyKeys[k as keyof typeof morphologySlotCopyKeys])
      : k;
  }
  function isPronoun(key: string) {
    return ["present_ik", "present_jij", "present_hij", "present_wij"].includes(key);
  }
  function compactSlotLabel(key: string) {
    if (isPronoun(key)) {
      return key.slice("present_".length);
    }
    if (["past_singular", "past_plural", "past_participle", "auxiliary", "present_plural_other"].includes(key)) {
      return t("shortSlots." + morphologySlotCopyKeys[key as keyof typeof morphologySlotCopyKeys]);
    }
    return slotLabel(key);
  }
  function rows(keys: string[], forms: Record<string, string[] | undefined>, owners = variants) {
    return keys.length ? (
      <dl className={s.table}>
        {keys.map((k) => k === "forms" ? (
          <div key={k} data-lexical-form={k}>
            <dt className="sr-only">{copy.article.usage}</dt>
            <dd><UsageExamples translationLanguage={translationLanguage} variants={owners} language={contentLanguage} values={forms[k]?.filter(value => value !== lexical.unitHeadword) ?? []}/></dd>
          </div>
        ) : (
          <div key={k} data-lexical-form={k}>
            <dt title={slotLabel(k)} lang={isPronoun(k) ? contentLanguage : interfaceLanguage}
              className={isPronoun(k) ? details.formLine : s.slot}>{compactSlotLabel(k)}</dt>
            <dd className={details.formLine} lang={contentLanguage} dir="auto">
              <FormValues values={forms[k]} slot={k} variants={owners} language={translationLanguage}/>
            </dd>
          </div>
        ))}
      </dl>
    ) : null;
  }
  return (
    <div className={s.article}>
      {(reviewed || hasDisclosure || inlineFields.length > 0 || (contentLanguage && prompts.length > 0)) && (
        <section className={`${reading.contentSection} ${s.forms}`} data-lexical-variants data-practicing={practicing || undefined}>
          {!practicing && reviewed && <div className={s.localForms}>
            <ReviewedForms display={reviewed} {...{variants,interfaceLanguage,contentLanguage,translationLanguage}}/>
          </div>}
          {!practicing && inlineFields.length > 0 && <div className={s.localForms}>{rows(inlineFields, variants[0].forms)}</div>}
          {hasDisclosure ? <h3>
            {canExpand ? (
              <button type="button" className={reading.sectionToggle} aria-expanded={formsOpen && !practicing}
                aria-controls={id + "-forms"} onClick={() => {
                  setPracticeOpen(false);
                  setFormsOpen(practicing || !formsOpen);
                }}>
                <Table2 size={12} aria-hidden />
                <span>{formTitle}</span>
                <ChevronDown size={14} aria-hidden />
              </button>
            ) : <><Table2 size={12} aria-hidden /><span>{formTitle}</span></>}
          </h3> : <span/>}
          {contentLanguage && prompts.length > 0 && (
            <MorphologyPractice
              prompts={prompts}
              interfaceLanguage={interfaceLanguage}
              languageCode={contentLanguage}
              inline={{ open: practicing, setOpen: setPracticeOpen }}
            />
          )}
          {hasDisclosure && <div className={s.formBody} hidden={practicing} data-single={!!single}>
            <SenseCardReveal open={formsOpen}>
              <div id={id + "-forms"}>
                {tableFields.length > 0 && <div className={s.shared}>{rows(tableFields, variants[0].forms)}</div>}
                {variants.map((v, index) => {
                  const local = alternatives.filter((k) => v.forms[k]?.length);
                  const changed = local.filter(
                    (k) => JSON.stringify(v.forms[k]) !== JSON.stringify(variants[0].forms[k]),
                  );
                  const replacement = v.forms.replacement_infinitive?.length && v.forms.auxiliary?.length;
                  const concise = replacement
                    ? ["auxiliary", "replacement_infinitive"]
                    : index && changed.length
                      ? changed
                      : local;
                  const summary = concise
                    .map((k) => (k === "present_jij" ? "jij " : "") + v.forms[k]?.join(" / "))
                    .join(replacement ? " + " : " · ");
                  const excluded = v.excludedExercises
                    .filter((k) => Object.hasOwn(morphologySlotCopyKeys, k))
                    .map(slotLabel);
                  if (!local.length && (!v.label || auxiliaryCue) && !v.note && !excluded.length) return null;
                  const body = (
                    <div className={single ? s.single : s.variant}>
                      {rows(local, v.forms, [v])}
                      {v.label && !auxiliaryCue && (
                        <p className={s.explanation} lang={contentLanguage} dir="auto">
                          {v.label}<FormGloss language={translationLanguage} text={sharedGloss([v], translationLanguage, "label")}/>
                        </p>
                      )}
                      {v.note && (
                        <p className={reading.explanation} lang={contentLanguage} dir="auto">
                          {v.note}<FormGloss language={translationLanguage} text={sharedGloss([v], translationLanguage, "note")}/>
                        </p>
                      )}
                      {!!excluded.length && <p className={reading.explanation}>{t("excludedExercises", { exercises: excluded.join(", ") })}</p>}
                    </div>
                  );
                  return (
                    <div key={v.condition} data-lexical-condition={v.condition}>
                      {variants.length >= 3 && summary ? (
                        <Disclosure
                          title={
                            <span className={details.formLine} lang={contentLanguage} dir="auto">
                              {summary}
                            </span>
                          }
                        >
                          {body}
                        </Disclosure>
                      ) : (
                        body
                      )}
                    </div>
                  );
                })}
              </div>
            </SenseCardReveal>
            {auxiliaryCue && (
              <div data-lexical-condition={auxiliaryCue.condition}>
                {rows(["auxiliary"], auxiliaryCue.forms)}
                <p className={s.explanation} lang={contentLanguage} dir="auto">{auxiliaryCue.label}<FormGloss language={translationLanguage} text={sharedGloss([auxiliaryCue], translationLanguage, "label")}/></p>
              </div>
            )}
          </div>}
        </section>
      )}
      {lexical.components?.length ? (
        <section className={reading.contentSection} data-lexical-components>
          <h3>{t("components")}</h3>
          <p className={reading.usagePattern} lang={contentLanguage} dir="auto">
            {lexical.components.join(" · ")}
          </p>
        </section>
      ) : null}
      {items.length > 0 && (
        <section aria-label={copy.wordDetails.relations} data-lexical-relations>
          {groups.map(([kind, title, Icon]) => {
            const group = items.filter(item => item.section === kind);
            if (!group.length) return null;
            return (
              <div key={kind} className={`${reading.contentSection} ${s.group}`} data-relation={kind}>
                <div className={s.groupHeader}>
                  <h3>
                    <Icon size={12} aria-hidden />
                    <span>{title}</span>
                  </h3>
                  {kind === firstGroup && notes.length > 1 && (
                    <button type="button" onClick={() => setOpen(all ? [] : notes)}>
                      {t(all ? "collapseAll" : "expandAll")}
                    </button>
                  )}
                </div>
                {group.map(
                  ({
                    text,
                    targetEntryId,
                    targetHeadwordGroupId,
                    i,
                    duplicate,
                    ordinal,
                    definition,
                    preview,
                    extra,
                    gloss,
                    kind: relationKind,
                  }) => {
                    const expanded = open.includes(i);
                    const toggle = () =>
                      setOpen((previous) =>
                        previous.includes(i) ? previous.filter((index) => index !== i) : [...previous, i],
                      );
                    const detailId = id + "-" + i;
                    const targetLabel = ordinal == null ? text : text + " · " + ordinal;
                    const label = [targetLabel, definition || preview].filter(Boolean).join(" — ");
                    return (
                      <div key={i} className={s.item} data-lexical-relation={relationKind}>
                        <div className={`${reading.literary} ${s.word}`} lang={contentLanguage} dir="auto">
                          {targetEntryId && targetHeadwordGroupId && onFollow ? (
                            <button
                              type="button"
                              aria-label={duplicate ? label : targetLabel}
                              aria-describedby={!duplicate && preview ? detailId + "-preview" : undefined}
                              onClick={() => onFollow({ text, targetEntryId, targetHeadwordGroupId })}
                            >
                              {text}{ordinal != null && <sup>{ordinal}</sup>}
                              <ArrowUpRight size={12} aria-hidden />
                            </button>
                          ) : (
                            text
                          )}
                        </div>
                        <RelationTranslation entryId={targetEntryId} groupId={targetHeadwordGroupId} gloss={gloss}/>
                        {extra && (
                          <button
                            type="button"
                            className={s.note}
                            aria-controls={detailId}
                            aria-expanded={expanded}
                            onClick={toggle}
                            aria-label={copy.article.usage + " · " + label}
                          >
                            <ChevronDown size={16} aria-hidden />
                          </button>
                        )}
                        {definition && (
                          <p className={`${reading.usagePattern} ${s.target}`} lang={contentLanguage} dir="auto">
                            {definition}
                          </p>
                        )}
                        {preview && (
                          <p id={detailId + "-preview"} className={s.explanation} lang={contentLanguage} dir="auto">
                            {preview}
                          </p>
                        )}
                        {extra && (
                          <SenseCardReveal open={expanded}>
                            <p id={detailId} className={s.explanation} lang={contentLanguage} dir="auto">
                              {extra}
                            </p>
                          </SenseCardReveal>
                        )}
                        {(!extra || expanded) && <RelationNoteTranslation gloss={gloss}/>}
                      </div>
                    );
                  },
                )}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
