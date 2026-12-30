"use client";

import { SenseCardReportAction } from "@/components/feedback/SenseCardReportSheet";
import { freezeSenseCardDiagnosticSnapshot } from "@/lib/feedback/diagnosticReportClient";
import { Tooltip } from "@/components/Tooltip";
import { interfaceDirection } from "@/lib/i18n/registry";
import React from "react";
import {useAdditionalCardTranslation,useSourceOnlyTranslation} from "@/components/practice/article/AdditionalCardTranslation";
import { useTrainingFaceFit } from "../useTrainingFaceFit";
import { TrainingShortcutKeys, TrainingShortcutLabel, useTrainingShortcut } from "../TrainingShortcutContext";
import { useTrainingMediaPin, type TrainingMediaPin } from "../TrainingMediaPins";
import { useTrainingPinGesture } from "../useTrainingPinGesture";
import type { TrainingHotkeyId } from "../trainingHotkeys";
import { useTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import {
  Languages,
  Lightbulb,
  Lock,
  MoreHorizontal,
  Volume2,
} from "lucide-react";
import approved from "../approvedTrainingCard.module.css";
import chrome from "@/components/practice/article/senseChrome.module.css";
import translationFeedback from "@/components/practice/article/translationFeedback.module.css";
import {TranslationPlaceholder, TranslationFailure} from "@/components/practice/article/TranslationFeedback";
import {ArticleTranslation,ArticleContentNode,ArticleMeaningDetails} from "@/components/practice/article/ArticleContent";
import {ArticleSenseRelations} from "@/components/practice/article/ArticleWordDetails";
import { ArticleLexicalDetails, type ExactLexicalRelationTarget } from "@/components/practice/article/ArticleLexicalDetails";
import {lexicalRelationDetail} from "@/components/practice/article/wordDetailsPresentation";
import {ProductionArticleReading} from "@/components/practice/article/ProductionArticleReading";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { platformV2Message } from "@/lib/platform/platformV2ClientI18n";
import {
  SenseCardReveal,
  SenseCardScrollFade,
  SenseCardHeadwordLockup,
} from "../SenseCardChrome";

import type {
  TrainingCardAnswer,
  TrainingCardPrompt,
} from "@/lib/training/exerciseCardPresentation";

export const approvedTrainingCardStageClassName =
  `mx-auto flex h-full min-h-0 w-full max-w-[760px] flex-1 flex-col gap-[10px] font-sense-sans [container-type:inline-size] ${approved.stage}`;

/** Stage classes for the active presentation; approved screens use palette roles. */
export function trainingStageClassName() {
  return approvedTrainingCardStageClassName;
}

const CompactAnswerContext = React.createContext(false);

export function useCompactAnswerLayout() {
  return React.useContext(CompactAnswerContext);
}

function useCompactAnswerReading(onLayoutWillChange: () => void) {
  const [compact, setCompact] = React.useState(false);
  const current = React.useRef(false);
  const beforeChange = React.useRef(onLayoutWillChange);
  beforeChange.current = onLayoutWillChange;
  React.useEffect(() => {
    const query = window.matchMedia("(max-height: 600px)");
    const update = () => {
      if (query.matches === current.current) return;
      beforeChange.current();
      current.current = query.matches;
      setCompact(query.matches);
    };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return compact;
}

export function TrainingCardShell({
  illustrated = false,
  answerVisible,
  contentLabel,
  scrollMoreLabel,
  onReachEnd,
  children,
}: {
  illustrated?: boolean;
  answerVisible: boolean;
  contentLabel: string;
  scrollMoreLabel: string;
  onReachEnd?: () => void;
  children: React.ReactNode;
}) {
  const shell = React.useRef<HTMLElement>(null);
  const previousReading = React.useRef<HTMLElement | null>(null);
  const compact = useCompactAnswerReading(() => {
    const reading = shell.current?.querySelector<HTMLElement>('[data-testid="training-answer-scroll"]');
    previousReading.current = reading && document.activeElement === reading ? reading : null;
  }) && answerVisible && !illustrated;
  React.useLayoutEffect(() => {
    const previous = previousReading.current;
    previousReading.current = null;
    if (!previous || (document.activeElement !== previous && document.activeElement !== document.body)) return;
    const next = shell.current?.querySelector<HTMLElement>('[data-testid="training-answer-scroll"]');
    if (next !== previous) next?.focus({preventScroll:true});
  }, [compact]);
  return (
    <article
      ref={shell}
      data-testid="training-sense-card-shell"
      className={`relative flex min-h-0 max-h-none flex-1 flex-col overflow-hidden ${approved.shell} ${answerVisible && !illustrated ? "gap-[6px] p-[18px]" : ""}`}
    >
      <CompactAnswerContext.Provider value={compact}>
        <CompactAnswerReading compact={compact} label={contentLabel} scrollMoreLabel={scrollMoreLabel} onReachEnd={onReachEnd}>{children}</CompactAnswerReading>
      </CompactAnswerContext.Provider>
    </article>
  );
}

function CompactAnswerReading({compact,label,scrollMoreLabel,onReachEnd,children}: {compact:boolean; label:string; scrollMoreLabel:string; onReachEnd?:()=>void; children:React.ReactNode}) {
  const {preferences} = useTrainingInteractions();
  const focusPending = React.useRef(false);
  const viewport = React.useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = React.useState({top:false,bottom:false});
  const update = React.useCallback(() => {
    const node = viewport.current;
    if (!node || !compact) return;
    const remaining = node.scrollHeight - node.clientHeight - node.scrollTop;
    if (remaining <= 2 && focusPending.current) {
      focusPending.current = false;
      window.requestAnimationFrame(() => onReachEnd?.());
    }
    setScroll(previous => {
      const next = {top:node.scrollTop > 2, bottom:remaining > 2};
      return previous.top === next.top && previous.bottom === next.bottom ? previous : next;
    });
  }, [compact, onReachEnd]);
  React.useLayoutEffect(() => {
    const node = viewport.current;
    if (!node || !compact) return;
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(node);
    if (node.firstElementChild) observer?.observe(node.firstElementChild);
    return () => observer?.disconnect();
  }, [children, compact, update]);
  return <div className={compact ? "relative min-h-0 flex-1" : "contents"}>
    <div ref={viewport} data-testid={compact ? "training-answer-scroll" : undefined} data-reading-layout={compact ? "compact" : undefined} role={compact ? "region" : undefined} aria-label={compact ? label : undefined} tabIndex={compact ? 0 : undefined}
      data-scroll-top={compact ? (scroll.top ? "faded" : "clear") : undefined} data-scroll-bottom={compact ? (scroll.bottom ? "faded" : "clear") : undefined}
      onScroll={compact ? update : undefined} onKeyDown={event => { if (compact && event.key === " ") event.stopPropagation(); }}
      className={compact ? `${approved.compactAnswerScroll} ${approved.cardScroll}` : "contents"}><div className={compact ? undefined : "contents"}>{children}</div></div>
    {compact ? <TrainingScrollCues scroll={scroll} label={scrollMoreLabel} onMore={() => {
      focusPending.current = true;
      viewport.current?.scrollBy({
        top: Math.max(120, viewport.current.clientHeight * 0.65),
        behavior: preferences.animation && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto",
      });
    }} /> : null}
  </div>;
}

const reviewTone = {
  fail: "text-rose-600 before:bg-rose-400 dark:text-rose-300 dark:before:bg-rose-300",
  hard: "text-lime-700 before:bg-lime-500 dark:text-lime-300 dark:before:bg-lime-300",
  success:
    "text-emerald-700 before:bg-emerald-500 dark:text-emerald-300 dark:before:bg-emerald-300",
  easy: "text-teal-700 before:bg-teal-400 dark:text-teal-200 dark:before:bg-teal-200",
} as const;

export type TrainingHeaderParts = {
  toolbar: React.ReactNode;
  headword: React.ReactNode;
  translation: React.ReactNode;
};

export function TrainingCardAnswerHeader({
  renderHeader,
  model,
  face,
  languageControl,
  headerActions,
  isolateHeaderActivation,
  translationVisible,
  translationAvailable,
  contentLanguage,
  translationLanguage,
  interfaceLanguage = "en",
  translationPending = false,
  translationFailed = false,
  onRetryTranslation,
  translationLabel,
  audioLabel,
  moreLabel,
  busy,
  onPlayAudio,
  onToggleTranslation,
  onOpenDetails,
  detailsButtonLabel,
}: {
  renderHeader?: (parts: TrainingHeaderParts) => React.ReactNode;
  model: TrainingCardAnswer;
  face?: "word" | "description";
  languageControl?: React.ReactNode;
  headerActions?: React.ReactNode;
  isolateHeaderActivation?: boolean;
  translationVisible: boolean;
  translationAvailable: boolean;
  contentLanguage?: string;
  translationLanguage?: string;
  interfaceLanguage?: OnboardingLanguage;
  translationPending?: boolean;
  translationFailed?: boolean;
  onRetryTranslation?: () => void;
  translationLabel: string;
  audioLabel: string;
  moreLabel: string;
  busy: boolean;
  onPlayAudio?: () => void;
  onToggleTranslation: () => void;
  onOpenDetails?: () => void;
  detailsButtonLabel?: string;
}) {
  const additional = useAdditionalCardTranslation();
  const sourceOnly = useSourceOnlyTranslation(contentLanguage);
  // The RTL audio control sits directly above the left-aligned learning word.
  const audioTooltip = interfaceDirection(interfaceLanguage) === "rtl"
    ? face === "word" && !headerActions ? "right" : "top"
    : "bottom";
  const parts: TrainingHeaderParts = {
    toolbar: (
      <div className={approved.headerRow}>
        <div className={chrome.metadata}>
          {model.partOfSpeech ? (
            <span className={chrome.pos} data-testid={face ? "training-face-part-of-speech" : undefined}>
              <span className={chrome.dot} />
              <span title={model.partOfSpeech}>
                {trainingPartOfSpeechLabel(model.partOfSpeech)}
              </span>
            </span>
          ) : null}
          {model.coreVocabularyLabel ? (
            <span className={chrome.badge}>
              {model.coreVocabularyLabel}
            </span>
          ) : null}
          {languageControl}
        </div>
        <div
          data-testid={face === "word" ? "training-card-audio-corner" : "training-answer-header-actions"}
          className="flex shrink-0 items-center gap-[7px]"
          onKeyDown={isolateHeaderActivation ? event => {
            if (event.key === " ") event.stopPropagation();
          } : undefined}
        >
          {headerActions}
          {face !== "description" && <TrainingCardIconButton
            tour="audio" label={audioLabel} shortcut="audio"
            tooltipSide={audioTooltip}
            pin={face ? "faceAudio" : "answerAudio"}
            disabled={busy || !onPlayAudio}
            onClick={() => onPlayAudio?.()}
          >
            <Volume2 aria-hidden="true" className="h-5 w-5" />
          </TrainingCardIconButton>}
          {!face && !sourceOnly && (
            <TrainingCardIconButton
              label={translationLabel} shortcut="translation"
              pin="translation"
              active={translationVisible}
              pending={translationVisible && (translationPending || additional?.status === "pending")}
              disabled={busy || !translationAvailable}
              onClick={onToggleTranslation}
            >
              <Languages aria-hidden="true" className="h-5 w-5" />
            </TrainingCardIconButton>
          )}
          {!face && onOpenDetails ? (
            <TrainingCardIconButton
              tour="details" label={moreLabel} shortcut="details"
              disabled={busy}
              onClick={onOpenDetails}
            >
              <MoreHorizontal aria-hidden="true" className="h-5 w-5" />
            </TrainingCardIconButton>
          ) : null}
        </div>
      </div>
    ),
    headword: face !== "description" && (
      <SenseCardHeadwordLockup
        meaning={model.meaning}
        interfaceLanguage={interfaceLanguage}
        article={model.article}
        headword={model.headword}
        plainHeadword={model.plainHeadword}
        tone="light"
        showMetadata={false}
        variant="training-answer"
        meaningSide={face ? "front" : "back"}
        detailsButtonLabel={detailsButtonLabel}
      />
    ),
    translation: !face && (
      <ArticleTranslation testId="entry-translation" classes={{translationEmphasis:"mt-0 text-[length:var(--reading-translation-emphasis-size,15px)] font-bold text-amber-700 dark:text-[#E9C46A]"}} markContentTranslation={false} translationKey="entry" literalText={model.entryLiteralTranslation ?? null} text={[model.entryTranslation,...(model.entryTranslationAlternatives??[])].filter(Boolean).join(" · ")} visible={translationVisible} pending={translationPending} failed={translationFailed} onRetry={onRetryTranslation} interfaceLanguage={interfaceLanguage} emphasis language={translationLanguage}/>
    ),
  };
  if (renderHeader) return renderHeader(parts);
  return (
    <header className="relative z-10 flex shrink-0 flex-col gap-0">
      {parts.toolbar}
      {parts.headword}
      {parts.translation}
    </header>
  );
}

function trainingPartOfSpeechLabel(value: string) {
  return value === "zelfstandig naamwoord" || value === "substantief"
    ? "zn."
    : value === "bijvoeglijk naamwoord"
      ? "bn."
      : value;
}

export function TrainingPartOfSpeech({value, className = ""}: {value: string; className?: string}) {
  return (
    <span data-testid="training-face-part-of-speech" className={`${chrome.metadata} ${className}`}>
      <span className={chrome.pos}>
        <span aria-hidden="true" className={chrome.dot} />
        {trainingPartOfSpeechLabel(value)}
      </span>
    </span>
  );
}

export function TrainingCardFace({
  prompt,
  meaning,
  interfaceLanguage = "en",
  label,
  partOfSpeech,
  recallTarget,
  contextLabel,
  hint,
  hintVisible,
  hintLabel,
  contentLabel,
  scrollMoreLabel,
}: {
  prompt: TrainingCardPrompt;
  meaning?: {ordinal:number;total:number};
  interfaceLanguage?: OnboardingLanguage;
  label?: string;
  partOfSpeech?: string;
  recallTarget?: string;
  contextLabel?: string;
  hint?: { text: string };
  hintVisible: boolean;
  hintLabel: string;
  contentLabel: string;
  scrollMoreLabel?: string;
}) {
  const { preferences } = useTrainingInteractions();
  const fit = useTrainingFaceFit(JSON.stringify([prompt, recallTarget, hint, label, contextLabel, partOfSpeech]));
  return (
    <div className="relative min-h-0 flex-1">
    <div
      ref={fit.viewport}
      onScroll={fit.updateScroll}
      data-scroll-top={fit.scroll.top ? "faded" : "clear"}
      data-scroll-bottom={fit.scroll.bottom ? "faded" : "clear"}
      data-testid="training-face-scroll"
      role="region"
      aria-label={contentLabel}
      tabIndex={0}
      onKeyDown={(event) => {
        // Space scrolls a focused reading region; it must not reveal the answer.
        if (event.key === " ") event.stopPropagation();
      }}
      className={`h-full min-h-0 overflow-y-auto overscroll-contain rounded-[14px] outline-none ${approved.cardScroll}`}
    >
      <div ref={fit.layout} className={approved.faceLayout}>
        <div className={approved.facePrelude}>
          {partOfSpeech ? (
            <TrainingPartOfSpeech value={partOfSpeech} className="self-start mb-auto" />
          ) : null}
          {label ? (
            <span className={approved.faceInstruction}>
              {label}
            </span>
          ) : null}
          {recallTarget ? <p data-face-fit dir="auto" data-testid="training-face-recall-target" className={approved.recallTarget}>{recallTarget}</p> : null}
          {contextLabel ? <p className={approved.faceInstruction}>{contextLabel}</p> : null}
        </div>
        <div className={approved.facePrompt} data-testid="training-main-prompt">
          {prompt.kind === "explanation" ? (
            <>
              <p
                data-face-fit
                data-testid="reverse-prompt"
                dir="auto"
                className={contextLabel ? approved.faceContext : "max-w-[34rem] text-center font-sense-serif text-[length:var(--reading-body-prompt-size,clamp(1.55rem,5cqi,2.4rem))] leading-[1.22] text-slate-900 dark:text-slate-50"}
              >
                {prompt.text}
              </p>
            </>
          ) : (
            <SenseCardHeadwordLockup
              meaning={meaning}
              interfaceLanguage={interfaceLanguage}
              article={prompt.article}
              headword={prompt.text}
              plainHeadword={prompt.plainText}
              tone="light"
              showMetadata={false}
              variant="training-face"
            />
          )}
        </div>
        {hint ? (
          <aside className={approved.faceHint} data-visible={hintVisible} data-motion={preferences.animation ? undefined : "off"} aria-hidden={!hintVisible}>
            <p className={approved.faceHintLabel}>
              {hintLabel}
            </p>
            <p data-face-fit dir="auto" className={approved.faceHintText}>
              {hint.text}
            </p>
          </aside>
        ) : <div />}
      </div>
    </div>
    <TrainingScrollCues scroll={fit.scroll} label={scrollMoreLabel ?? contentLabel} onMore={() => {
      fit.viewport.current?.scrollBy({
        top: Math.max(120, fit.viewport.current.clientHeight * 0.65),
        behavior: preferences.animation ? "smooth" : "auto",
      });
    }} />
    </div>
  );
}

export function TrainingCardAnswerBody({
  model,
  translationVisible,
  translationPending = false,
  translationFailed = false,
  onRetryTranslation,
  interfaceLanguage,
  contentLanguage,
  translationLanguage,
  onFollowLexicalRelation,
  onReachEnd,
}: {
  model: TrainingCardAnswer;
  translationVisible: boolean;
  translationPending?: boolean;
  translationFailed?: boolean;
  onRetryTranslation?: () => void;
  interfaceLanguage: OnboardingLanguage;
  contentLanguage?: string;
  translationLanguage?: string;
  onFollowLexicalRelation?: (target: ExactLexicalRelationTarget) => void;
  onReachEnd: () => void;
}) {
  const compact = React.useContext(CompactAnswerContext);
  const {scrollRef, scrollState, updateScrollState} = useTrainingReadingScroll();
  const continuationFocusPendingRef = React.useRef(false);
  const t = (key: string) => platformV2Message(interfaceLanguage, key);
  const definitions = model.definitions.filter(
    (item) => item.kind === "definition",
  );
  const usagePatterns = model.definitions.filter(
    (item) => item.kind === "usage-pattern",
  );
  const notes = model.definitions.filter((item) => item.kind === "usage-note");
  const examples = model.examples.filter((item) => item.kind === "example");
  const idioms = model.examples.filter(
    (item) => item.kind === "idiom" || item.kind === "idiom-explanation",
  );
  React.useEffect(() => {
    if (scrollState.bottom || !continuationFocusPendingRef.current) return;
    continuationFocusPendingRef.current = false;
    window.requestAnimationFrame(onReachEnd);
  }, [onReachEnd, scrollState.bottom]);

  return (
    <div className={compact ? "relative" : "relative min-h-0 flex-1"}>
      <div
        ref={scrollRef}
        data-testid={compact ? undefined : "training-answer-scroll"}
        data-reading-layout={compact ? undefined : "regular"}
        role={compact ? undefined : "region"}
        aria-label={compact ? undefined : t("senseCard.training.content")}
        tabIndex={compact ? undefined : 0}
        onKeyDown={event => {
          // Space scrolls reading content rather than turning the card over.
          if (event.key === " ") event.stopPropagation();
        }}
        data-scroll-top={scrollState.top ? "faded" : "clear"}
        data-scroll-bottom={scrollState.bottom ? "faded" : "clear"}
        onScroll={updateScrollState}
        className={compact ? "pb-5 pt-2" : `h-full overflow-y-auto pb-5 pt-2 ${approved.answerScroll} ${approved.cardScroll}`}
      >
        <ProductionArticleReading>
          {definitions.map(node=><ArticleContentNode key={node.contentNodeId} node={node} lead interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage} translationLanguage={translationLanguage} translationVisible={translationVisible} translationPending={translationPending} translationFailed={translationFailed} onRetryTranslation={onRetryTranslation}/>)}
          <ArticleSenseRelations relation={lexicalRelationDetail(model.wordDetails,translationLanguage)} interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage} translationLanguage={translationLanguage} translationVisible={translationVisible} translationPending={translationPending} translationFailed={translationFailed} onRetryTranslation={onRetryTranslation}/>
          <ArticleMeaningDetails definition={null} details={[...usagePatterns,...examples,...idioms,...notes]} noteMaterial={model.noteMaterial} interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage} translationLanguage={translationLanguage} translationVisible={translationVisible} translationPending={translationPending} translationFailed={translationFailed} onRetryTranslation={onRetryTranslation}/>
          <ArticleLexicalDetails translationVisible={translationVisible} translationLanguage={translationLanguage}
            wordDetails={model.wordDetails} headword={model.plainHeadword ?? model.headword}
            meaning={definitions[0]?.text} interfaceLanguage={interfaceLanguage} contentLanguage={contentLanguage}
            onFollowRelation={onFollowLexicalRelation}/>
        </ProductionArticleReading>

      </div>
      {!compact ? <TrainingScrollCues scroll={scrollState} label={t("senseCard.scroll.more")} onMore={() => {
        continuationFocusPendingRef.current = true;
        scrollRef.current?.scrollBy({
          top: Math.max(120, scrollRef.current.clientHeight * 0.65),
          behavior: "smooth",
        });
      }} /> : null}
    </div>
  );
}

export function TrainingCardFaceControls({
  busy,
  hintAvailable,
  hintVisible,
  showHintLabel,
  hideHintLabel,
  showAnswerLabel,
  onToggleHint,
  onShowAnswer,
  showAnswerRef,
}: {
  busy: boolean;
  hintAvailable: boolean;
  hintVisible: boolean;
  showHintLabel: string;
  hideHintLabel: string;
  showAnswerLabel: string;
  onToggleHint: () => void;
  onShowAnswer: () => void;
  showAnswerRef: React.RefObject<HTMLButtonElement>;
}) {
  const answer = useTrainingShortcut("answer");
  const hint = useTrainingShortcut("hint");
  const hintLabel = hintVisible ? hideHintLabel : showHintLabel;
  return (
    <div className="flex gap-2">
      {hintAvailable ? (
        <Tooltip showOnFocus={false} mouseHoverOnly content={
          <>{hintLabel}{!busy && hint.labels.length > 0 && <>{" "}<TrainingShortcutKeys labels={hint.labels} tooltip /></>}</>
        }>
          <button
            type="button"
            aria-label={hintLabel}
            data-training-press="hint"
            aria-keyshortcuts={hint.aria}
            disabled={busy}
            onClick={onToggleHint}
            className={approved.hint}
          >
            <Lightbulb aria-hidden="true" className="h-5 w-5" />
          </button>
        </Tooltip>
      ) : null}
      <button
        data-onboarding="reveal" ref={showAnswerRef}
        type="button"
        aria-label={showAnswerLabel}
        data-training-press="answer"
        aria-keyshortcuts={answer.aria}
        disabled={busy}
        onClick={onShowAnswer}
        className={`${approved.primary} flex-1`}
      >
        <TrainingShortcutLabel label={showAnswerLabel} badge={answer.badge} />
      </button>
    </div>
  );
}
export function TrainingCardReviewButton({
  result,
  label,
  busy,
  onClick,
  buttonRef,
}: {
  result: keyof typeof reviewTone;
  label: string;
  busy: boolean;
  onClick: () => void;
  buttonRef?: React.RefObject<HTMLButtonElement>;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      disabled={busy}
      onClick={onClick}
      className={`relative overflow-hidden rounded-xl border border-slate-300 bg-white px-2 font-bold outline-none transition before:absolute before:inset-y-0 before:left-0 before:w-1 hover:bg-slate-100 focus-visible:bg-slate-100 disabled:opacity-50 dark:border-[#7B8491] dark:bg-[#11141A] dark:hover:bg-[#202630] dark:focus-visible:bg-[#202630] h-[42px] text-xs ${reviewTone[result]}`}
    >
      {label}
    </button>
  );
}
export const trainingReviewGridClassName =
  "grid h-[90px] grid-cols-2 grid-rows-2 gap-[6px] sm:h-[42px] sm:grid-cols-4 sm:grid-rows-1";
export function useTrainingReadingScroll() {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [scrollState, setScrollState] = React.useState({
    top: false,
    bottom: false,
  });
  const updateScrollState = React.useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    const maxScroll = Math.max(0, node.scrollHeight - node.clientHeight);
    const top = node.scrollTop > 2;
    const bottom = maxScroll - node.scrollTop > 2;
    setScrollState(previous => previous.top === top && previous.bottom === bottom ? previous : {top, bottom});
  }, []);

  React.useLayoutEffect(() => {
    updateScrollState();
    const node = scrollRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateScrollState);
    observer.observe(node);
    for (const child of Array.from(node.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [updateScrollState]);

  return {scrollRef, scrollState, updateScrollState};
}

export function TrainingScrollCues({
  scroll,
  label,
  onMore,
}: {
  scroll: { top: boolean; bottom: boolean };
  label: string;
  onMore: () => void;
}) {
  return (
    <>
      {scroll.top ? <SenseCardScrollFade edge="top" className={approved.trainingScrollFade} /> : null}
      {scroll.bottom ? (
        <SenseCardScrollFade edge="bottom" className={approved.trainingScrollFade} action={{ label, onClick: onMore }} />
      ) : null}
    </>
  );
}

export function TrainingCardIconButton({
  tooltipSide = "bottom",
  tour,
  label,
  shortcut,
  pin,
  active,
  pending = false,
  disabled = false,
  onClick,
  children,
}: {
  tooltipSide?: React.ComponentProps<typeof Tooltip>["side"];
  tour?:string;
  label: string;
  shortcut?: TrainingHotkeyId;
  pin?: TrainingMediaPin;
  active?: boolean;
  pending?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const key = useTrainingShortcut(shortcut);
  const mediaPin = useTrainingMediaPin(pin);
  const gesture = useTrainingPinGesture(mediaPin, disabled, onClick, active);
  const button = (
    <button data-onboarding={tour}
      type="button"
      aria-label={label}
      data-training-press={shortcut}
      aria-keyshortcuts={!disabled ? key.aria : undefined}
      aria-pressed={active}
      aria-busy={pending || undefined}
      disabled={disabled}
      data-training-media-pin={mediaPin ? pin : undefined}
      data-training-media-pinned={mediaPin?.pinned}
      {...gesture}
      onClickCapture={tour === "details" ? event => event.currentTarget.focus({preventScroll: true}) : undefined}
      className={`${chrome.iconAction} ${pending ? translationFeedback.shimmer : ""}`}
    >
      {children}
      {mediaPin?.pinned && <Lock size={10} className={approved.mediaLock} aria-hidden="true" />}
    </button>
  );
  return <Tooltip side={tooltipSide} showOnFocus={false} mouseHoverOnly content={
    <>{label}{!disabled && key.labels.length > 0 && <>{" "}<TrainingShortcutKeys labels={key.labels} tooltip /></>}</>
  }>{button}</Tooltip>;
}

type TrainingReportInput = Omit<Parameters<typeof freezeSenseCardDiagnosticSnapshot>[0], "route"> & {
  interfaceLanguage: OnboardingLanguage;
  disabled: boolean;
};

export function trainingCardReportAction({
  group, entry, target, operation, interfaceLanguage, disabled,
}: TrainingReportInput) {
  const available = entry.reportContentRevision && entry.capabilities.some(capability => {
    if (capability.actionId !== "report-content" || capability.target.entryId !== entry.entryId) return false;
    return target
      ? target.entryId === entry.entryId && capability.target.kind === "content-node" &&
        capability.target.contentNodeId === target.contentNodeId &&
        capability.target.sourceTextFingerprint === target.sourceTextFingerprint
      : capability.target.kind === "entry";
  });
  return available ? (
    <SenseCardReportAction appearance="training-text" interfaceLanguage={interfaceLanguage} disabled={disabled}
      snapshot={() => freezeSenseCardDiagnosticSnapshot({ route: "training", group, entry, target, operation })} />
  ) : undefined;
}

export function TrainingCardSecondaryActions({
  reportAction,
  children,
}: {
  reportAction?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div data-testid="training-secondary-actions" className={approved.secondaryActions}>
      {reportAction ?? <span />}
      {children}
    </div>
  );
}
