import React, { type ReactNode } from "react";
import { PreviewLocaleBoundary } from "../PreviewLocaleBoundary";
import { ExclusionFeedbackPrototype } from "./ExclusionFeedbackPrototype";
import { TranslationFeedbackGate } from "./TranslationFeedbackGate";
import { TranslationTabSyncGate } from "./TranslationTabSyncGate";
import {RelatedWordGate} from "./RelatedWordGate";
import {ReleaseReviewGate} from "./ReleaseReviewGate";
import {ProgressDensityGate} from "./ProgressDensityGate";
import { TrainingSessionStateGate } from "./TrainingSessionStateGate";
import { ExerciseCardGate } from "./ExerciseCardGate";
import { SenseCardGateHarness } from "./SenseCardGateHarness";
import {
  ReadingSizePrototype,
  ReadingSettingsGate,
} from "./ReadingSizePrototype";
import { UnifiedDetailsGate } from "./UnifiedDetailsGate";
import { normalizeReadingSize } from "@/lib/reading/readingSize";

export const dynamic = "force-dynamic";

function preview(language: string, fixture: ReactNode, secondLanguage?: string) {
  return <PreviewLocaleBoundary language={language} secondLanguage={secondLanguage}>{fixture}</PreviewLocaleBoundary>;
}

export default async function SenseCardGatePage({
  searchParams: query,
}: {
  searchParams?: Promise<{
    prototype?: string;
    size?: string;
    wrapper?: string;
    fixture?: string;
    mode?: string;
    language?: string;
    family?: string;
    state?: string;
  }>;
}) {
  const searchParams = await query;
  if (process.env.NODE_ENV === "production") {
    return <main className="p-8">Not available in production.</main>;
  }
  if (searchParams?.prototype === "exclusion-feedback") return <ExclusionFeedbackPrototype/>;
  if (searchParams?.prototype === "translation-feedback") return preview("ru", <TranslationFeedbackGate />);
  if (searchParams?.prototype === "release-review") return preview("ru", <ReleaseReviewGate />);
  if (searchParams?.prototype === "progress-density") return preview("ru", <ProgressDensityGate />);
  if (searchParams?.prototype === "translation-tab-sync") return <TranslationTabSyncGate/>;
  if (searchParams?.prototype === "session-states") {
    const language = searchParams.language === "ru" || searchParams.language === "nl" ? searchParams.language : "en";
    return preview(language, <TrainingSessionStateGate
      language={language}
      family={searchParams.family === "sentence" ? "sentence" : "idiom"}
      state={searchParams.state === "context-pending" || searchParams.state === "empty" || searchParams.state === "loading" || searchParams.state === "error" || searchParams.state === "unsupported" || searchParams.state === "exhausted" || searchParams.state === "failure" ? searchParams.state : "complete"}
      dark={searchParams.mode === "dark"} />);
  }
  if (searchParams?.prototype === "related-words") return preview("en", <RelatedWordGate />);
  if (searchParams?.prototype === "exercise") return preview("en", <ExerciseCardGate cow={searchParams.fixture === "koe"} />);
  if (searchParams?.prototype === "reading") {
    return preview("nl", <ReadingSizePrototype />);
  }
  if (searchParams?.prototype === "details") {
    return preview("nl",
      <UnifiedDetailsGate
        size={normalizeReadingSize(searchParams.size)}
        drawer={searchParams.wrapper === "drawer"}
        fixture={searchParams.fixture === "long" ? "long" : "bank"}
      />
    );
  }
  if (searchParams?.prototype === "reading-settings") {
    return preview("nl", <ReadingSettingsGate />);
  }
  return preview("nl", <SenseCardGateHarness />, "ru");
}
