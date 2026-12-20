"use client";
import { matchInterfaceLanguage } from "@/lib/i18n/registry";
import { ensureInterfaceLanguage } from "@/lib/i18n/clientSnapshot";
import { getInterfaceSnapshot, subscribeInterfaceSnapshot } from "@/lib/i18n/runtime";

import React from "react";
import type {PlatformEntryNoteMaterialV2} from "../../../../../packages/shared/types/platformV2";
import {useAdditionalCardTranslation,additionalTranslationText} from "./AdditionalCardTranslation";
import {ChevronDown,List,Pencil,Quote,StickyNote} from "lucide-react";
import type {OnboardingLanguage} from "@/lib/onboardingI18n";
import type {PlatformV2SenseContentNode} from "@/lib/platform/projections/platformV2SenseContent";
import {getUiMessages} from "@/lib/uiMessages";
import {SenseCardReveal} from "@/components/training/SenseCardChrome";
import s from "./articleContent.module.css";
import {TranslationPlaceholder, TranslationFailure} from "./TranslationFeedback";

// Presentation consumes the normalized content tree, never provider raw or fixtures.
export type ArticleContentClasses=Readonly<Record<string,string>>;
type Presentation={
 interfaceLanguage:OnboardingLanguage;
 contentLanguage?:string;
 translationLanguage?:string;
 translationVisible?:boolean;
 translationPending?:boolean;
 translationFailed?:boolean;
 onRetryTranslation?:()=>void;
 classes?:ArticleContentClasses;
};

type ArticleTranslationProps = {
 text?: string | null;
 literalText?: string | null;
 visible: boolean;
 pending?: boolean;
 failed?: boolean;
 onRetry?: () => void;
 interfaceLanguage?: OnboardingLanguage;
 emphasis?: boolean;
 multiline?: boolean;
 language?: string;
 classes?: ArticleContentClasses;
 translationKey?: string;
 sourceTextFingerprint?: string;
 testId?: string;
 markContentTranslation?: boolean;
};

function LiteralTranslation({ text, language, visible }: { text: string; language: string; visible: boolean }) {
  const readLabel = (): string | undefined => getInterfaceSnapshot().catalogs[language]?.ui.article.literally;
  // The server can have more languages than the browser has at hydration.
  const label = React.useSyncExternalStore(subscribeInterfaceSnapshot, readLabel, () => undefined);
  React.useEffect(() => {
    if (visible && !label) void ensureInterfaceLanguage(language);
  }, [visible, language, label]);
  return <span data-literal-translation="true" className={s.literalTranslation}>({label && label + ": "}{text})</span>;
}

export function ArticleTranslation({text,literalText,visible,pending=false,failed=false,onRetry,interfaceLanguage="en",emphasis=false,multiline=false,language,classes=s,translationKey,sourceTextFingerprint,testId,markContentTranslation=true}:ArticleTranslationProps){
 const additional=useAdditionalCardTranslation();
 const secondary=additionalTranslationText(additional,translationKey,sourceTextFingerprint);
 // Idioms pass null when the primary literal is absent: the secondary language
 // can still have its own literal, paired with its own natural translation.
 const secondaryLiteral=literalText !== undefined ? additionalTranslationText(additional,translationKey,sourceTextFingerprint,true) : undefined;
 const row=(value:string|null|undefined,literal:string|null|undefined,code:string|undefined,loading:boolean,error:boolean,retry:(()=>void)|undefined,label:boolean)=>{
  if(!value&&!loading&&!error)return null;
  const literalLanguage = matchInterfaceLanguage(code) ?? interfaceLanguage;
  return <SenseCardReveal open={visible}>
   {value ? <p
    lang={code} dir="auto"
    data-testid={code === language ? testId : undefined}
    data-content-translation={markContentTranslation ? "true" : undefined}
    data-translation-language={code}
    className={emphasis?classes.translationEmphasis:classes.translation}
   >
    {label&&<span className={s.languageLabel}>{code?.toUpperCase()}</span>}
    {value}
    {literal&&<> <LiteralTranslation text={literal} language={literalLanguage} visible={visible}/></>}
   </p> : <div data-translation-language={code}>
    {label&&<span className={s.languageLabel}>{code?.toUpperCase()}</span>}
    {error&&retry ? <TranslationFailure language={interfaceLanguage} onRetry={retry}/> : loading ? <TranslationPlaceholder emphasis={emphasis} multiline={multiline}/> : null}
   </div>}
  </SenseCardReveal>;
 };
 return <>
  {row(text,literalText,language,pending,failed,onRetry,Boolean(additional?.labelPrimary))}
  {additional&&translationKey&&row(secondary,secondaryLiteral,additional.language,additional.status==="pending",additional.status==="failed",additional.retry,true)}
 </>;
}

export function ArticleContentNode({node,interfaceLanguage,contentLanguage,translationLanguage,translationVisible=false,translationPending=false,translationFailed=false,onRetryTranslation,classes=s,lead=false,sourceOnly=false}:Presentation&{node:PlatformV2SenseContentNode;lead?:boolean;sourceOnly?:boolean}){
 const copy=getUiMessages(interfaceLanguage).article;
 const literary=node.kind==="example"||node.kind==="idiom";
 const translation=!sourceOnly&&<ArticleTranslation translationKey={node.contentNodeId} sourceTextFingerprint={node.sourceTextFingerprint} text={node.translation} literalText={node.kind === "idiom" ? node.literalTranslation ?? null : undefined} pending={translationPending} failed={translationFailed} onRetry={onRetryTranslation} interfaceLanguage={interfaceLanguage} multiline={node.kind === "definition"} visible={translationVisible} language={translationLanguage} classes={classes}/>;
 const children=node.children.length>0&&<div className={classes.children}>{node.children.map(child=><ArticleContentNode key={child.contentNodeId} node={child} interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage} translationLanguage={translationLanguage} translationVisible={translationVisible} translationPending={translationPending} translationFailed={translationFailed} onRetryTranslation={onRetryTranslation} classes={classes}/>)}</div>;
 if(node.kind==="usage-note" && node.noteParagraphs?.length) {
  return <div className={classes.contentSection} data-content-node-id={node.contentNodeId}>
   {node.noteParagraphs.map((text,index)=><div key={index} className={classes.contentNode} data-kind={node.kind} data-content-kind={node.kind}>
    <div className={classes.contentPair}><p lang={contentLanguage} dir="auto" className={classes.explanation}>{text}</p></div>
   </div>)}
   {translation}
   {children}
  </div>;
 }
 return <div className={classes.contentNode} data-kind={node.kind} data-content-kind={node.kind} data-content-node-id={node.contentNodeId} data-parent-content-node-id={node.parentContentNodeId??undefined}>
  <div className={classes.contentPair}>
   {!lead&&<span className={classes.nodeRole} data-role={node.kind==="example"?"example":"explanation"}>{node.kind==="example"?copy.example:node.kind==="idiom-explanation"||node.kind==="definition"?copy.explanation:copy.note}</span>}
   <p lang={contentLanguage} dir="auto" className={lead?classes.definitionText:literary?classes.literary:node.kind==="usage-pattern"?classes.usagePattern:classes.explanation}>{node.text}</p>
   {translation}
  </div>
  {children}
 </div>;
}

function DictionaryNotes({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  return (
    <section className={s.contentSection} data-section="notes">
      <h3>
        <button type="button" className={s.sectionToggle} aria-expanded={open}
          aria-controls={id} onClick={() => setOpen(value => !value)}>
          <Quote size={12} aria-hidden />
          <span>{label}</span>
          <ChevronDown size={14} aria-hidden />
        </button>
      </h3>
      <SenseCardReveal open={open}>
        <div id={id} className={`${s.contentSection} ${s.noteBody}`}>{children}</div>
      </SenseCardReveal>
    </section>
  );
}

export function ArticleMeaningDetails({definition,details,noteMaterial,onEditOwnNote,...presentation}:Presentation&{definition:PlatformV2SenseContentNode|null;details:PlatformV2SenseContentNode[];noteMaterial?:PlatformEntryNoteMaterialV2[];onEditOwnNote?:()=>void}){
 const classes=presentation.classes??s;const copy=getUiMessages(presentation.interfaceLanguage).article;
 const groups=[
  {id:"examples",label:copy.examples,nodes:details.filter(n=>n.kind==="example")},
  {id:"usage",label:copy.usage,nodes:details.filter(n=>n.kind==="usage-pattern")},
  {id:"expressions",label:copy.expressions,nodes:details.filter(n=>n.kind==="idiom"||n.kind==="idiom-explanation")},
  {id:"notes",label:copy.note,nodes:details.filter(n=>!["example","usage-pattern","idiom","idiom-explanation"].includes(n.kind))},
 ];
 return <>
  {definition?.children.map(node => <ArticleContentNode key={node.contentNodeId} node={node} {...presentation}/>)}
  {groups.filter(group => group.nodes.length).map(group => {
    const content = group.nodes.map(node =>
      <ArticleContentNode key={node.contentNodeId} node={node} {...presentation}/>
    );
    if (group.id === "notes") {
      return <DictionaryNotes key={group.nodes[0].contentNodeId} label={group.label}>{content}</DictionaryNotes>;
    }
    return <section className={classes.contentSection} key={group.id} data-section={group.id}>
      <h3>
        {group.id === "examples" ? <List size={12} aria-hidden /> : <Quote size={12} aria-hidden />}
        <span>{group.label}</span>
      </h3>
      {content}
    </section>;
  })}
  <ArticleNoteMaterial onEditOwnNote={onEditOwnNote} notes={noteMaterial} interfaceLanguage={presentation.interfaceLanguage} classes={classes}/>
 </>;
}

/** Authorized overlays remain read-only text, separate from reportable study nodes. */
export function ArticleNoteMaterial({notes,interfaceLanguage,onEditOwnNote,classes=s}:{onEditOwnNote?:()=>void;notes?:PlatformEntryNoteMaterialV2[];interfaceLanguage:OnboardingLanguage;classes?:ArticleContentClasses}){
 const copy=getUiMessages(interfaceLanguage).article;
 return <>{[...(notes??[])].sort((a,b)=>Number(a.isOwn)-Number(b.isOwn)).map(note=><section key={note.noteId} className={classes.contentSection} data-note-id={note.noteId} data-note-origin={note.isOwn?"own":"shared"}>
  <h3>{note.isOwn?<StickyNote size={13} aria-hidden="true"/>:<Quote size={12} aria-hidden="true"/>}<span>{note.isOwn?copy.myNote:copy.authorNote}</span></h3>
  <p lang="" dir="auto" className={`${classes.explanation} ${s.noteMaterialText} ${note.isOwn?s.ownNoteRail:''}`}>{note.text}{note.isOwn&&onEditOwnNote&&<button type="button" aria-label={copy.myNote} className={s.notePencil} onClick={onEditOwnNote}><Pencil size={13} aria-hidden="true"/></button>}</p>
 </section>)}</>;
}

/** Fixed approved reading recipe; comparison choices stay in the prototype. */
export function ArticleReadingFrame({children,className=""}:{children:React.ReactNode;className?:string}){
 return <div className={`${s.detail} ${className}`} data-nesting="hybrid" data-nested-reading="literary" data-role-labels="border" data-nested-text-inset="inset" data-example-line="none" data-translation-ink="warm">{children}</div>;
}
