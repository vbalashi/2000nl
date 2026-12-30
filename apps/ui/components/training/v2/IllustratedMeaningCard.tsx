"use client";
import React from "react";
import { Lightbulb } from "lucide-react";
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
import { TrainingCardAnswerHeader, useTrainingReadingScroll } from "./TrainingCardTemplates";
import { ArticleLexicalDetails, type ExactLexicalRelationTarget } from "@/components/practice/article/ArticleLexicalDetails";
import type { TrainingSenseCardContent, TrainingSenseCardModel } from "./trainingSenseCardModel";
import { SenseCardScrollFade } from "../SenseCardChrome";
import { MeaningCardHeader } from "./MeaningCardHeader";
import scroll from "./meaningCardScroll.module.css";
import { FittingExamples } from "./FittingExamples";
import { FullArticleButton } from "./FullArticleButton";
import { MeaningScene } from "./MeaningScene";
import styles from "./illustration.module.css";

export type GuestMeaningCardMedia = {
  headerActions: React.ReactNode;
  feedback: React.ReactNode;
  audioFeedback: React.ReactNode;
  translationVisible: boolean;
  translationPending: boolean;
  translationLabel: string;
  onToggleTranslation?: () => void;
  onPlayAudio: () => void;
};

type Props = {
  model: TrainingSenseCardModel;
  showToolbar?: boolean;
  guestMedia?: GuestMeaningCardMedia;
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
  model, showToolbar = true, guestMedia, reverse, answerVisible, interfaceLanguage, prompt, example, scene,
  translationLanguage, translationVisible: normalTranslationVisible, onToggleTranslation,
  translationPending, translationFailed, onRetryTranslation,
  onPlayAudio, onOpenDetails, fullArticleAvailable, contentLanguage, onReachEnd, onFollowLexicalRelation, busy,
}: Props) {
  const t = (key: string) => platformV2Message(interfaceLanguage, key);
  const [translated, setTranslated] = useDefinitionLanguage();
  const { scrollRef, scrollState, updateScrollState } = useTrainingReadingScroll();
  const articleButton = React.useRef<HTMLButtonElement>(null);
  const { preferences } = useTrainingInteractions();
  const continuation = React.useRef(false);
  React.useEffect(() => {
    if (!continuation.current || scrollState.bottom) return;
    continuation.current = false;
    window.requestAnimationFrame(onReachEnd);
  }, [scrollState.bottom, onReachEnd]);
  const scrollMore = () => {
    const reading = scrollRef.current;
    if (!reading) return;
    continuation.current = answerVisible;
    const inset = parseFloat(getComputedStyle(reading).scrollPaddingTop) || 0;
    const smooth = preferences.animation && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    reading.scrollBy({top: (reading.clientHeight - inset) * 0.8, behavior: smooth ? "smooth" : "auto"});
  };
  const displayPrompt = reverse && !answerVisible && prompt?.kind === "definition" && prompt.definitionRecallText
    ? {...prompt, text: prompt.definitionRecallText} : prompt;
  const translationVisible = guestMedia?.translationVisible ?? normalTranslationVisible;
  const localDefinition = prompt?.translation?.trim();
  const toggleTranslation = guestMedia?.onToggleTranslation ?? onToggleTranslation;
  const canSwitch = Boolean(!guestMedia && localDefinition && translationLanguage && contentLanguage && translationLanguage !== contentLanguage);
  const useLocal = translated && canSwitch;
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
    <div ref={scrollRef} onScroll={updateScrollState} className={`${styles.reading} ${scroll.viewport}`} tabIndex={0} role="region" aria-label={t("senseCard.training.content")}
      data-testid={answerVisible ? "training-answer-scroll" : "training-face-scroll"}
      data-scroll-top={scrollState.top ? "faded" : "clear"}
      data-scroll-bottom={scrollState.bottom ? "faded" : "clear"}
      data-motion={preferences.animation ? "enabled" : undefined}
      data-answer={answerVisible}
      data-guest-media={guestMedia ? (translationVisible ? "translated" : "source") : undefined}
      data-direction={reverse ? "reverse" : "direct"}
      onKeyDown={event => { if (event.key === " " && event.target === event.currentTarget) event.stopPropagation(); }}>
      <TrainingCardAnswerHeader
        renderHeader={parts => <MeaningCardHeader {...parts}
          toolbar={showToolbar || guestMedia ? <>{parts.toolbar}{guestMedia?.audioFeedback}</> : null}
          headword={guestMedia && parts.headword ? <div lang={contentLanguage}>{parts.headword}</div> : parts.headword}
          translation={guestMedia?.feedback || parts.translation} showTop={scrollState.top}/>}
        model={model}
        face={answerVisible ? undefined : reverse ? "description" : "word"}
        languageControl={languageControl}
        interfaceLanguage={interfaceLanguage}
        {...translation}
        headerActions={guestMedia?.headerActions}
        isolateHeaderActivation={Boolean(guestMedia)}
        translationPending={guestMedia?.translationPending ?? translationPending}
        contentLanguage={contentLanguage} translationAvailable={Boolean(toggleTranslation)}
        translationLabel={guestMedia?.translationLabel ?? t("senseCard.translation.request")}
        audioLabel={t("senseCard.audio.play")}
        moreLabel={t("senseCard.wordDetails.open")}
        busy={busy}
        onPlayAudio={guestMedia?.onPlayAudio ?? onPlayAudio}
        onToggleTranslation={() => toggleTranslation?.()}
        onOpenDetails={showFullArticle ? undefined : onOpenDetails}
        detailsButtonLabel={fullArticleAvailable ? t("features.dictionaryMorphology.fullArticle") : undefined}
      />
      <ProductionArticleReading>
        {displayPrompt && <div className={styles.content} aria-hidden={!showMeaning}
          data-testid={reverse && !answerVisible ? "reverse-prompt" : undefined}
          ref={node => { if (node) node.inert = !showMeaning; }}>
          {model.materialSource && <small data-testid="training-material-source"
            className="block text-xs font-medium opacity-70">{model.materialSource}</small>}
          {canSwitch && contentLanguage && translationLanguage ? <BilingualDefinition node={displayPrompt} interfaceLanguage={interfaceLanguage}
            contentLanguage={contentLanguage} translationLanguage={translationLanguage} translated={useLocal}
            onChange={setTranslated} enabled={showMeaning && !busy} motion={preferences.animation}/> :
          <ArticleContentNode lead sourceOnly={!guestMedia} interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage}
            {...translation} node={{...displayPrompt, children: [], translation: guestMedia ? displayPrompt.translation : undefined}}/>}
          {scene && <MeaningScene key={scene.src} scene={scene} visibleDefinition={showMeaning ? displayPrompt : null}/>}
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
          <FullArticleButton buttonRef={articleButton} language={interfaceLanguage} busy={busy} onOpen={onOpenDetails}/>
        )}
      </ProductionArticleReading>
    </div>
    {scrollState.bottom && <SenseCardScrollFade edge="bottom" className={scroll.fade}
      action={{label: t("senseCard.scroll.more"), onClick: scrollMore}}/>}
    </>
  );
}
