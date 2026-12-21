import {articleSeparator} from "@/lib/languages/nounArticle";
import {useTrainingInteractions} from "@/components/practice/ui/TrainingInteractionPreferences";
import React from "react";
import {MeaningIndicator, type MeaningPosition} from "./MeaningIndicator";
import type {OnboardingLanguage} from "@/lib/onboardingI18n";
import translationFeedback from "@/components/practice/article/translationFeedback.module.css";
import {useHeadwordFit} from "./useHeadwordFit";
import { BookOpen, Repeat2 } from "lucide-react";
import { HeadwordWithPronunciationBreaks } from "./HeadwordWithPronunciationBreaks";
import approvedCard from "./approvedTrainingCard.module.css";
import chrome from "@/components/practice/article/senseChrome.module.css";
import surfaces from "@/components/practice/article/articleSurfaces.module.css";

type Tone = "light" | "dark";

/** Quiet action class for the active presentation (approved: palette roles and text scale). */
export function senseCardQuietAction() {
  return approvedCard.quietAction;
}

export function SenseCardHeadwordLockup({
  article,
  meaning,
  meaningSide,
  detailsButtonLabel,
  interfaceLanguage = "en",
  headword,
  plainHeadword,
  partOfSpeech,
  coreVocabularyLabel,
  dictionaryLabel,
  dictionaryInSummary = false,
  tone,
  headerActions,
  metadataContent,
  articleContent,
  headwordContent,
  showMetadata = true,
  variant = "default",
}: {
  meaning?: MeaningPosition;
  meaningSide?: "front" | "back";
  detailsButtonLabel?: string;
  interfaceLanguage?: OnboardingLanguage;
  article?: string | null;
  headword: string;
  plainHeadword?: string;
  partOfSpeech?: string | null;
  coreVocabularyLabel?: string | null;
  dictionaryLabel?: string | null;
  dictionaryInSummary?: boolean;
  tone: Tone;
  headerActions?: React.ReactNode;
  metadataContent?: React.ReactNode;
  articleContent?: React.ReactNode;
  headwordContent?: React.ReactNode;
  showMetadata?: boolean;
  variant?: "default" | "training-face" | "training-answer" | "article";
}) {
  const {preferences} = useTrainingInteractions();
  const fit = useHeadwordFit(`${headword}:${plainHeadword}:${article}:${variant}:${preferences.syllableDoubleTap}:${preferences.showSyllables}`, !/\s/.test(headword.trim()), variant === "training-face");
  const longHeadword = headword.replaceAll("·", "").length > 18;
  const training = variant !== "default";
  const answer = variant === "training-answer";
  const trainingWordSize = variant === "article" ? "text-[length:var(--practice-text-headword,36px)]" : longHeadword
    ? "text-[length:var(--reading-headword-long-size,32px)] sm:text-[length:var(--reading-headword-long-size-sm,40px)]"
    : answer
      ? "text-[length:var(--reading-headword-answer-size,44px)]"
      : "text-[length:var(--reading-headword-face-size,48px)]";
  const wordGap = article && !articleSeparator(article) ? "gap-0"
    : training && variant !== "article" ? "gap-[0.22rem]" : "gap-[0.22em]";
  const primaryText = chrome.headword;
  const mutedText = chrome.article;
  const metadataVisible =
    showMetadata && Boolean(metadataContent || partOfSpeech || coreVocabularyLabel);

  return (
    <div className={`relative min-w-0 ${variant === "training-face" ? "w-full" : ""}`} data-testid="sense-card-headword-lockup">
      {showMetadata && dictionaryLabel ? (
        <div data-testid="sense-card-dictionary-source" className={`${chrome.metadata} mb-2 ${dictionaryInSummary ? chrome.sourceInSummary : ""}`} title={dictionaryLabel}>
          <BookOpen size={14} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{dictionaryLabel}</span>
        </div>
      ) : null}
      {metadataVisible || headerActions ? (
        <div
          className="flex min-h-8 min-w-0 items-center justify-between gap-3"
          data-testid="sense-card-header-row"
        >
          {metadataVisible ? (
            <div
              className={chrome.metadata}
              data-testid="sense-card-metadata"
            >
              {metadataContent}
              {partOfSpeech ? (
                <span className={chrome.pos}>
                  <span className={chrome.dot} />
                  {partOfSpeech}
                </span>
              ) : null}
              {coreVocabularyLabel ? (
                <span
                  className={chrome.badge}
                >
                  {coreVocabularyLabel}
                </span>
              ) : null}
            </div>
          ) : (
            <span />
          )}
          {headerActions ? (
            <div
              className="flex shrink-0 items-center gap-2"
              data-testid="sense-card-header-actions"
            >
              {headerActions}
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        className={`flex min-w-0 items-start ${
          metadataVisible || headerActions ? "mt-3" : ""
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center font-sense-serif">
            <div
              ref={fit.row}
              dir="auto"
              style={meaning && variant === "training-face" ? {display:"grid",gridTemplateColumns:"minmax(0, 1fr) auto minmax(0, 1fr)"} : undefined}
              className={`flex w-full min-w-0 items-baseline ${variant === "training-face" ? "justify-center text-center" : ""} ${training ? trainingWordSize : ""} ${wordGap} ${
                longHeadword ? "flex-1" : ""
              }`}
            >
              {article || articleContent ? (
                <span
                  ref={fit.article}
                  style={meaning && variant === "training-face" ? {gridColumn:1,justifySelf:"end"} : undefined}
                  className={`shrink-0 leading-none ${mutedText} ${
                    training
                      ? "pb-[0.16em] text-[0.5em]"
                      : "text-[1.35rem] sm:text-[1.5rem]"
                  }`}
                >
                  {articleContent ?? article}
                </span>
              ) : null}
              <h2
                ref={fit.word}
                style={meaning ? {position:"relative",gridColumn:variant === "training-face" ? 2 : undefined} : undefined}
                aria-label={plainHeadword ?? headword.replace(/[·ˈˌ]/g, "")}
                data-long-headword={longHeadword ? "true" : "false"}
                className={`${chrome.wordFit} min-w-0 break-words tracking-[-0.035em] ${primaryText} ${
                  training
                    ? variant === "article" ? "text-[length:var(--practice-text-headword,36px)] font-medium leading-[1.1]" : "text-[1em] font-medium leading-[1]"
                    : longHeadword
                      ? "text-[1.75rem] font-normal leading-[0.96] sm:text-[2.2rem]"
                      : "text-[2.65rem] font-normal leading-[0.92] sm:text-[3rem]"
                }`}
              >
                {headwordContent ?? <HeadwordWithPronunciationBreaks text={headword} plainText={plainHeadword} />}
                {meaning ? <MeaningIndicator meaning={meaning} language={interfaceLanguage} side={meaningSide ?? (variant === "training-face" ? "front" : "back")} detailsButtonLabel={detailsButtonLabel}/> : null}
              </h2>
            </div>
          </div>
        </div>
      </div>

    </div>
  );
}

export function SenseCardHeaderAction({
  label,
  accent = false,
  pending = false,
  pressed,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  accent?: boolean;
  pending?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      aria-busy={pending || undefined}
      onClick={onClick}
      className={`${chrome.headerAction} ${pending ? translationFeedback.shimmer : ""}`}
    >
      {children}
    </button>
  );
}

export function SenseSectionHeader({
  label,
  icon,
  count,
  tone,
}: {
  label: string;
  icon?: React.ReactNode;
  count?: number;
  tone: Tone;
}) {
  return (
    <div
      data-testid="sense-section-header"
      className={chrome.section}
    >
      {icon ? <span className="shrink-0">{icon}</span> : null}
      <span className="shrink-0">{label}</span>
      <span
        className={chrome.sectionLine}
      />
      {typeof count === "number" ? (
        <span className={chrome.sectionCount}>{count}</span>
      ) : null}
    </div>
  );
}

export function SenseCardReveal({
  open,
  expandedClassName = "",
  children,
}: {
  open: boolean;
  expandedClassName?: string;
  children: React.ReactNode;
}) {
  const {preferences} = useTrainingInteractions();
  const contentRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (contentRef.current) contentRef.current.inert = !open;
  }, [open]);
  return (
    <div
      aria-hidden={!open}
      className={`grid ${preferences.animation?"transition-[grid-template-rows,opacity,margin] duration-300 ease-out":"transition-none"} motion-reduce:transition-none ${
        open
          ? `grid-rows-[1fr] opacity-100 ${expandedClassName}`
          : "mt-0 grid-rows-[0fr] opacity-0"
      }`}
    >
      <div ref={contentRef} className="min-h-0 overflow-hidden">
        {children}
      </div>
    </div>
  );
}

export function ExposureBadge({ count, tone }: { count: number; tone: Tone }) {
  return (
    <span
      className={chrome.exposure}
      aria-label={`${count}×`}
    >
      <RepeatIcon className="h-3 w-3" />
      {count}×
    </span>
  );
}

export function LearningStateBadge({
  label,
  tone,
}: {
  label: string;
  tone: Tone;
}) {
  return (
    <span
      className={`${chrome.exposure} ${chrome.learningState}`}
    >
      <RepeatIcon className="h-3 w-3" />
      {label}
    </span>
  );
}

export function SmallIcon({
  className,
  children,
}: {
  className: string;
  children: React.ReactNode;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export const senseCardScrollFadeHeight = 44;

export function SenseCardScrollFade({
  edge,
  className = "",
  action,
}: {
  edge: "top" | "bottom";
  className?: string;
  action?: { label: string; onClick: () => void };
}) {
  const isTop = edge === "top";
  const icon = (
    <SmallIcon className={`h-4 w-4 ${surfaces.scrollFadeIcon} ${isTop ? "" : "rotate-180"}`}>
      <path d="m6 14 6-6 6 6" />
    </SmallIcon>
  );
  return (
    <div
      aria-hidden={action ? undefined : true}
      data-scroll-affordance={edge}
      style={{ height: `min(${senseCardScrollFadeHeight}px, 25%)` }}
      className={`pointer-events-none absolute inset-x-0 z-20 flex justify-center px-4 ${surfaces.scrollFade} ${className} ${
        isTop ? "top-0 items-start pt-1" : "bottom-0 items-end pb-1"
      }`}
    >
      {action ? (
        <button type="button" aria-label={action.label} onClick={action.onClick} className={chrome.scrollCue}>
          {icon}
        </button>
      ) : icon}
    </div>
  );
}

export function RepeatIcon({ className }: { className: string }) {
  return <Repeat2 aria-hidden="true" className={className} />;
}

export function ListMarkerIcon({ className }: { className: string }) {
  return (
    <SmallIcon className={className}>
      <path d="M8 6h13M8 12h13M8 18h13" />
      <path d="M3 6h.01M3 12h.01M3 18h.01" />
    </SmallIcon>
  );
}

export function FlagIcon({ className }: { className: string }) {
  return (
    <SmallIcon className={className}>
      <path d="M5 21V4" />
      <path d="M5 5h10l-1.5 3L15 11H5" />
    </SmallIcon>
  );
}

export function UsagePatternIcon({ className }: { className: string }) {
  return (
    <SmallIcon className={className}>
      <path d="M8 4H6a2 2 0 0 0-2 2v4a2 2 0 0 1-2 2 2 2 0 0 1 2 2v4a2 2 0 0 0 2 2h2" />
      <path d="M16 4h2a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2 2 2 0 0 0-2 2v4a2 2 0 0 1-2 2h-2" />
    </SmallIcon>
  );
}

export function IdiomIcon({ className }: { className: string }) {
  return (
    <SmallIcon className={className}>
      <path d="M3 21c3 0 7-1 7-8V5c0-1.25-.75-2-2-2H4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2h3c0 3-1 5-4 6v2Z" />
      <path d="M15 21c3 0 7-1 7-8V5c0-1.25-.75-2-2-2h-4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2h3c0 3-1 5-4 6v2Z" />
    </SmallIcon>
  );
}

export function ChevronIcon({
  className,
  direction,
}: {
  className: string;
  direction: "up" | "down";
}) {
  return (
    <SmallIcon className={className}>
      <path d={direction === "up" ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6"} />
    </SmallIcon>
  );
}

// Keep existing New callers on the same state-badge component.
export { LearningStateBadge as NewExposureBadge };

export function SenseCardTranslateIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 5h9M8.5 3v2M6 8c1.2 2.6 3.1 4.4 5.5 5.5M11.5 8c-.8 2.2-2.3 4-4.5 5.5" />
      <path d="m14 19 3.5-9 3.5 9M15.2 16h4.6" />
    </svg>
  );
}
