"use client";
import React from "react";
import { BookOpen, Languages, List, Quote, Volume2 } from "lucide-react";
import { getUiMessages } from "@/lib/uiMessages";
import { localizedField } from "@/lib/i18n/catalog";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { IllustrationScene } from "../../../../../packages/shared/types/platformV2";
import type { TrainingCardAnswer } from "@/lib/training/exerciseCardPresentation";
import type { WordContextPrompt } from "@/lib/training/wordContextPrompt";
import { useTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import { TrainingCardIconButton, TrainingPartOfSpeech, TrainingScrollCues, useTrainingReadingScroll } from "./TrainingCardTemplates";
import { FullArticleButton } from "./FullArticleButton";
import { MeaningScene } from "./MeaningScene";
import { ArticleTranslation } from "@/components/practice/article/ArticleContent";
import { useAdditionalCardTranslation } from "@/components/practice/article/AdditionalCardTranslation";
import article from "@/components/practice/article/articleContent.module.css";
import scroll from "./meaningCardScroll.module.css";
import s from "./exerciseReading.module.css";

type Props = {
  context?: WordContextPrompt;
  targets?: string[];
  reverse?: boolean;
  model: TrainingCardAnswer;
  scene?: IllustrationScene;
  language: OnboardingLanguage;
  contentLanguage?: string;
  translationLanguage?: string;
  revealed: boolean;
  hint?: string;
  busy: boolean;
  translationVisible: boolean;
  translationPending?: boolean;
  translationFailed?: boolean;
  onRetryTranslation?: () => void;
  onTranslation?: () => void;
  onAudio?: () => void;
  onDetails?: () => void;
};

// A literal cue is safe only when the exact target is unique and complete.
// Do not stem words, resolve aliases, or infer a span in a free translation.
export function exactCue(text: string, word?: string) {
  if (!word || word.length < 4 || !/^[\p{L}\p{M}]+(?:[ -][\p{L}\p{M}]+)*$/u.test(word)) return;
  const matches = [...text.matchAll(new RegExp("(?<![\\p{L}\\p{M}\\p{N}'’-])" + word + "(?![\\p{L}\\p{M}\\p{N}'’-])", "giu"))];
  if (matches.length !== 1) return;
  const start = matches[0].index!;
  return [text.slice(0,start), matches[0][0], text.slice(start + matches[0][0].length)] as const;
}

function highlighted(text: string, cue?: ReturnType<typeof exactCue>) {
  return cue ? <>{cue[0]}<mark>{cue[1]}</mark>{cue[2]}</> : text;
}

function Mask({lines = 2}: {lines?: number}) {
  return <div aria-hidden className={s.mask}>{Array.from({length:lines}, (_,i) => <i key={i}/>)}</div>;
}

export function ExerciseReading({context, targets = [], reverse, model, scene, language, contentLanguage, translationLanguage,
  revealed, hint, busy, translationVisible, translationPending, translationFailed, onRetryTranslation,
  onTranslation, onAudio, onDetails}: Props) {
  const additional = useAdditionalCardTranslation();
  const {preferences} = useTrainingInteractions();
  const {scrollRef, scrollState, updateScrollState} = useTrainingReadingScroll();
  const t = (key: string) => platformV2Message(language, key);
  const definition = model.definitions.find(n => n.kind === "definition");
  // In sentence recall the definition follows the example, away from the headword.
  const withExplanation = context && scene?.status === "context";
  const example = model.examples.find(n => n.kind === "example");
  const word = model.plainHeadword || model.headword;
  const prompt = context ? context.text : reverse ? definition?.text : word;
  const cue = context && targets.length === 1 && context.recallTarget === targets[0] &&
    targets[0].toLowerCase() !== word.toLowerCase() ? exactCue(context.text, targets[0]) : undefined;
  const showTarget = context && !cue && targets.length > 0;
  const hideTranslation = revealed && !translationVisible;
  // One request covers the whole entry. Offer a single retry at the first missing field.
  const failedField = !context && !model.entryTranslation ? "entry"
    : !definition?.translation ? definition : !context ? example : undefined;
  const feedback = {
    visible: translationVisible, pending: translationPending,
    onRetry: onRetryTranslation, interfaceLanguage: language, language: translationLanguage,
  };
  const entryTranslation = <ArticleTranslation {...feedback} translationKey="entry" literalText={model.entryLiteralTranslation ?? null} failed={translationFailed && failedField === "entry"}
    text={[model.entryTranslation, ...(model.entryTranslationAlternatives ?? [])].filter(Boolean).join(" · ")}/>;
  const translation = (node: typeof definition) => node && (
    <ArticleTranslation {...feedback} translationKey={node.contentNodeId} failed={translationFailed && failedField === node}
      sourceTextFingerprint={node.sourceTextFingerprint} text={node.translation}
      literalText={node.kind === "idiom" ? node.literalTranslation ?? null : undefined}
      multiline={node.kind === "definition"}/>
  );
  const copy = getUiMessages(language);
  const idiom = copy.trainingHistory.exercises.idiom;
  const definitionLabel = t("senseCard.sections.definition");
  const instruction = contentLanguage?.split("-")[0] === "nl" && (showTarget || cue)
    ? "recallDutch" : showTarget ? "wordFor" : "wordInSentence";
  const label = context ? localizedField("sensePrompt", instruction)[language] : reverse ? definitionLabel : idiom;
  const original = context?.sourceText ?? example?.text;
  React.useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    updateScrollState();
  }, [revealed, scrollRef, updateScrollState]);

  return <>
    <div ref={scrollRef} onScroll={updateScrollState} tabIndex={0} role="region" aria-label={t("senseCard.training.content")}
      data-testid={revealed ? "training-answer-scroll" : "training-face-scroll"}
      className={scroll.viewport + " " + s.reading} data-motion={preferences.animation || undefined}
      data-exercise={context ? "translation" : "idiom"} data-revealed={revealed}>
      <div>
        <header className={s.toolbar}>
          <div className={`${article.fieldHeading} ${s.label}`}>
            {!context && (reverse ? <BookOpen size={12} aria-hidden/> : <Quote size={12} aria-hidden/>)}
            {label}
          </div>
          {revealed && <div data-testid="training-answer-header-actions" className={s.tools}>
            {onAudio && <TrainingCardIconButton label={t("senseCard.audio.play")} shortcut="audio" pin="answerAudio"
                disabled={busy} onClick={onAudio}><Volume2 size={19} aria-hidden/></TrainingCardIconButton>}
            {onTranslation && <TrainingCardIconButton label={t("senseCard.translation.request")} shortcut="translation" pin="translation"
              active={translationVisible} pending={translationVisible && (translationPending || additional?.status === "pending")} disabled={busy} onClick={onTranslation}><Languages size={19} aria-hidden/></TrainingCardIconButton>}
          </div>}
        </header>
        <div className={context ? s.expand : undefined} aria-hidden={context ? hideTranslation : undefined}>
          <div className={s.question}>
            {showTarget && <p data-testid={revealed ? "entry-translation" : "training-face-recall-target"}
              dir="auto" lang={translationLanguage}>{targets.join(" · ")}</p>}
            <p className={showTarget ? s.context : undefined} data-testid={context || reverse ? "reverse-prompt" : undefined} lang={context ? translationLanguage : contentLanguage}
              dir="auto" data-long={!showTarget && (prompt?.length ?? 0)>90}>{highlighted(prompt ?? "",cue)}</p>
            {hint && !revealed && <p className={s.hint} lang={contentLanguage}>{hint}</p>}
            {!context && revealed && (reverse ? translation(definition) : entryTranslation)}
          </div>
        </div>
        <div className={s.middle}>
          <div>
            {context && model.partOfSpeech && <TrainingPartOfSpeech value={model.partOfSpeech} className={s.pos}/>}
            {!context && <h3 className={article.fieldHeading}>
              {reverse ? <Quote size={12} aria-hidden/> : <BookOpen size={12} aria-hidden/>}
              {reverse ? idiom : definitionLabel}
            </h3>}
            {revealed ? <div className={s.answer}>
              {context || reverse ? <h2 lang={contentLanguage}>{model.article && <span>{model.article} </span>}{word}</h2>
                : <p lang={contentLanguage}>{definition?.text}</p>}
              {context ? (
                // The primary translation is already the recall prompt above.
                <ArticleTranslation translationKey="entry" visible={translationVisible} interfaceLanguage={language}/>
              ) : reverse ? entryTranslation : translation(definition)}
            </div> : <Mask lines={context ? 2 : 4}/>}
          </div>
          {scene && !withExplanation && (scene.status === "accept" || definition?.text.trim()) && (
            <div className={s.picture}>{revealed
              ? <MeaningScene key={scene.src} scene={scene} visibleDefinition={definition}/>
              : <div aria-hidden className={s.placeholder}/>}</div>
          )}
        </div>
        {original && <div className={s.example}>
          {!context && <h3 className={article.fieldHeading}><List size={12} aria-hidden/>{copy.article.example}</h3>}
          {revealed ? <div className={s.answer}>
            <p lang={contentLanguage}>{highlighted(original, context ? exactCue(original,word) : undefined)}</p>
            {context ? <ArticleTranslation translationKey={context.contentNodeId}
              sourceTextFingerprint={context.sourceTextFingerprint} visible={translationVisible}
              interfaceLanguage={language}/> : translation(example)}
          </div> : <Mask lines={3}/>}
        </div>}
        {context && revealed && definition && <div className={s.explanation}>
          <h3 className={article.fieldHeading}><BookOpen size={12} aria-hidden/>{definitionLabel}</h3>
          <p lang={contentLanguage}>{definition.text}</p>
          {translation(definition)}
          {withExplanation && scene && <MeaningScene key={scene.src} scene={scene} visibleDefinition={definition}/>}
        </div>}
        {revealed && onDetails && <FullArticleButton language={language} busy={busy} onOpen={onDetails}/>}
      </div>
    </div>
    <TrainingScrollCues scroll={scrollState} label={t("senseCard.scroll.more")} onMore={() => {
      const node = scrollRef.current;
      if (node) node.scrollBy({top: node.clientHeight * .8});
    }}/>
  </>;
}
