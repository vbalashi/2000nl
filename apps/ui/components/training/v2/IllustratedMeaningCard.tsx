"use client";
import React from "react";
import { BookOpen, ChevronRight, Lightbulb } from "lucide-react";
import article from "@/components/practice/article/articleContent.module.css";
import { ArticleContentNode, ArticleMeaningDetails } from "@/components/practice/article/ArticleContent";
import { ProductionArticleReading } from "@/components/practice/article/ProductionArticleReading";
import { ArticleSenseRelations } from "@/components/practice/article/ArticleWordDetails";
import { lexicalRelationDetail } from "@/components/practice/article/wordDetailsPresentation";
import { SegmentedControl } from "@/components/practice/ui/SegmentedControl";
import { useTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import type { IllustrationScene } from "../../../../../packages/shared/types/platformV2";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import { useDefinitionLanguage } from "./DefinitionLanguage";
import { BilingualDefinition } from "./BilingualDefinition";
import { TrainingCardAnswerHeader, TrainingScrollCues, useTrainingReadingScroll } from "./TrainingCardTemplates";
import { ArticleLexicalDetails, type ExactLexicalRelationTarget } from "@/components/practice/article/ArticleLexicalDetails";
import type { TrainingSenseCardContent, TrainingSenseCardModel } from "./trainingSenseCardModel";
import { SenseCardScrollFade } from "../SenseCardChrome";
import { FittingExamples } from "./FittingExamples";
import { useTrainingShortcut } from "../TrainingShortcutContext";
import { MeaningScene } from "./MeaningScene";
import styles from "./illustration.module.css";

type Props = {
  model: TrainingSenseCardModel;
  reverse: boolean;
  answerVisible: boolean;
  interfaceLanguage: OnboardingLanguage;
  prompt?: TrainingSenseCardContent;
  example?: TrainingSenseCardContent;
  onReachEnd: () => void;
  onFollowLexicalRelation?: (target: ExactLexicalRelationTarget) => void;
  scene?: IllustrationScene;
  translationLanguage?: string;
  translationVisible: boolean;
  translationPending?: boolean;
  translationFailed?: boolean;
  onRetryTranslation?: () => void;
  onToggleTranslation?: () => void;
  onPlayAudio?: () => void;
  onOpenDetails?: () => void;
  fullArticleAvailable: boolean;
  contentLanguage?: string;
  busy: boolean;
};

export function IllustratedMeaningCard({
  model, reverse, answerVisible, interfaceLanguage, prompt, example, scene,
  translationLanguage, translationVisible, onToggleTranslation,
  translationPending, translationFailed, onRetryTranslation,
  onPlayAudio, onOpenDetails, fullArticleAvailable, contentLanguage, onReachEnd, onFollowLexicalRelation, busy,
}: Props) {
  const t = (key: string) => platformV2Message(interfaceLanguage, key);
  const [translated, setTranslated] = useDefinitionLanguage();
  const { scrollRef, scrollState, updateScrollState } = useTrainingReadingScroll();
  const articleButton = React.useRef<HTMLButtonElement>(null);
  const detailsShortcut = useTrainingShortcut("details");
  const headingRef = React.useRef<HTMLDivElement>(null);
  const updateHeadingFade = React.useCallback(() => {
    const heading = headingRef.current;
    const body = heading?.nextElementSibling;
    if (!heading || !body) return;
    const covered = heading.getBoundingClientRect().bottom - body.getBoundingClientRect().top;
    heading.toggleAttribute("data-overlap", covered > 0);
  }, []);
  React.useLayoutEffect(updateHeadingFade);
  const continuation = React.useRef(false);
  React.useEffect(() => {
    if (!continuation.current || scrollState.bottom) return;
    continuation.current = false;
    window.requestAnimationFrame(onReachEnd);
  }, [scrollState.bottom, onReachEnd]);
  const localDefinition = prompt?.translation?.trim();
  const canSwitch = Boolean(localDefinition && translationLanguage && contentLanguage && translationLanguage !== contentLanguage);
  const useLocal = translated && canSwitch;
  const { preferences } = useTrainingInteractions();
  const showMeaning = answerVisible || reverse;
  const inlineDetails = answerVisible && (!onOpenDetails || prompt?.kind !== "definition");
  const showFullArticle = answerVisible && Boolean(onOpenDetails) && !inlineDetails;
  const translation = { translationLanguage, translationVisible, translationPending, translationFailed, onRetryTranslation };
  const examples = model.meaningExamples
    ?? [...model.examples, ...(prompt?.children ?? [])].filter(node => node.kind === "example");
  const needsFallback = answerVisible && !prompt && examples.length === 0;
  const languageControl = canSwitch ? (
    <div className={styles.lang}>
      <SegmentedControl standard compact label={t("senseCard.sections.definition")}>
        {[contentLanguage, translationLanguage].map((language, index) => (
          <button type="button" key={language} disabled={busy}
            aria-label={t("senseCard.sections.definition") + " · " + language}
            aria-pressed={useLocal === (index === 1)}
            onClick={() => setTranslated(index === 1)}>{language}</button>
        ))}
      </SegmentedControl>
    </div>
  ) : null;
  return (
    <>
    <div ref={scrollRef} onScroll={() => { updateScrollState(); updateHeadingFade(); }} className={styles.reading} tabIndex={0} role="region" aria-label={t("senseCard.training.content")}
      data-testid={answerVisible ? "training-answer-scroll" : "training-face-scroll"}
      data-scroll-top={scrollState.top ? "faded" : "clear"}
      data-scroll-bottom={scrollState.bottom ? "faded" : "clear"}
      data-motion={preferences.animation ? "enabled" : undefined}
      data-answer={answerVisible}
      data-direction={reverse ? "reverse" : "direct"}
      onKeyDown={event => { if (event.key === " " && event.target === event.currentTarget) event.stopPropagation(); }}>
      <div ref={headingRef} className={styles.heading}>
        <TrainingCardAnswerHeader
          model={model}
          face={answerVisible ? undefined : reverse ? "description" : "word"}
          languageControl={languageControl}
          interfaceLanguage={interfaceLanguage}
          {...translation}
          translationAvailable={Boolean(onToggleTranslation)}
          translationLabel={t("senseCard.translation.request")}
          audioLabel={t("senseCard.audio.play")}
          moreLabel={t("senseCard.wordDetails.open")}
          busy={busy}
          onPlayAudio={onPlayAudio}
          onToggleTranslation={() => onToggleTranslation?.()}
          onOpenDetails={showFullArticle ? undefined : onOpenDetails}
          detailsButtonLabel={fullArticleAvailable ? t("features.dictionaryMorphology.fullArticle") : undefined}
        />
        {reverse && !answerVisible && (
          <div className={styles.mask} aria-hidden="true"><i/><i/></div>
        )}
        {scrollState.top && (!reverse || answerVisible) && <SenseCardScrollFade edge="top" className={styles.wordFade}/>}
      </div>
      <ProductionArticleReading>
        {prompt && <div className={styles.content} aria-hidden={!showMeaning}
          data-testid={reverse && !answerVisible ? "reverse-prompt" : undefined}
          ref={node => { if (node) node.inert = !showMeaning; }}>
          {canSwitch && contentLanguage && translationLanguage ? <BilingualDefinition node={prompt} interfaceLanguage={interfaceLanguage}
            contentLanguage={contentLanguage} translationLanguage={translationLanguage} translated={useLocal}
            onChange={setTranslated} enabled={showMeaning && !busy} motion={preferences.animation}/> :
          <ArticleContentNode lead sourceOnly interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage}
            node={{...prompt, children: [], translation: undefined}}/>}
          {scene && <MeaningScene key={scene.src} scene={scene}/>}
        </div>}
        {example && !reverse && inlineDetails && (
          <section className={`${article.contentSection} ${styles.context}`} data-section="examples">
            <Lightbulb aria-hidden="true" size={17}/>
            <ArticleContentNode node={example}
              interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage}
              {...translation}/>
          </section>
        )}
        {(answerVisible || !reverse) && !inlineDetails && examples.length > 0 && (
          <FittingExamples reading={scrollRef} footer={articleButton}>
            {reverse ? <div className={styles.example}>
              <ArticleMeaningDetails definition={null} details={examples}
                interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage} {...translation}/>
            </div> : <section className={article.contentSection + " " + styles.context} data-section="examples">
              <Lightbulb aria-hidden="true" size={17}/>
              {(answerVisible ? examples : examples.slice(0,1)).map(node => <ArticleContentNode key={node.contentNodeId}
                sourceOnly={!answerVisible} node={answerVisible ? node : {...node, children: []}}
                interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage} {...(answerVisible ? translation : {})}/>)}
            </section>}
          </FittingExamples>
        )}
        {(inlineDetails || needsFallback) && <>
          <ArticleMeaningDetails definition={prompt?.kind === "definition" ? {...prompt, children: prompt.children.filter(node => node !== example)} : null}
            details={[...model.definitions, ...model.examples].filter(node => node !== prompt && (reverse || node !== example))}
            noteMaterial={model.noteMaterial} interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage} {...translation}/>
          <ArticleSenseRelations relation={lexicalRelationDetail(model.wordDetails, translationLanguage)}
            interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage} {...translation}/>
          <ArticleLexicalDetails translationVisible={translationVisible} translationLanguage={translationLanguage}
            wordDetails={model.wordDetails} headword={model.plainHeadword ?? model.headword}
            meaning={prompt?.text} interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage}
            onFollowRelation={onFollowLexicalRelation}/>
        </>}
        {showFullArticle && onOpenDetails && (
          <button data-onboarding="details" data-details-article ref={articleButton} type="button" className={styles.fullArticle} aria-keyshortcuts={!busy ? detailsShortcut.aria : undefined} disabled={busy} onClick={event => { event.currentTarget.focus({preventScroll: true}); onOpenDetails(); }}>
            <BookOpen size={18} aria-hidden/>{t("features.dictionaryMorphology.fullArticle")}{detailsShortcut.badge}<ChevronRight size={16} aria-hidden/>
          </button>
        )}
      </ProductionArticleReading>
    </div>
    <TrainingScrollCues scroll={{...scrollState, top: scrollState.top && reverse && !answerVisible}} label={t("senseCard.scroll.more")} onMore={() => {
      continuation.current = answerVisible;
      const reading = scrollRef.current;
      if (reading) reading.scrollBy({top: reading.clientHeight * 0.7, behavior: preferences.animation ? "smooth" : "auto"});
    }}/>
    </>
  );
}
