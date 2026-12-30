"use client";

import React, { useState } from "react";
import { GuestIntroduction } from "./GuestIntroduction";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { LearningLanguageSwitcher } from "@/components/navigation/LearningLanguageSwitcher";
import { AppFrame } from "@/components/navigation/AppFrame";
import { WordGamesContext } from "@/components/navigation/WordGamesContext";
import { TrainingOverview, type TrainingOverviewItem } from "@/components/practice/TrainingOverview";
import { ProductionArticleReading } from "@/components/practice/article/ProductionArticleReading";
import { isPracticePalette } from "@/components/practice/ui/appearance";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import { DailyExerciseLimit } from "@/components/training/DailyExerciseLimit";
import viewport from "@/components/training/pilot/accountTrainingOverview.module.css";
import { WordGlimpse } from "@/components/words/WordMap";
import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import { cacheStartupAppearance, type StartupThemeMode } from "@/lib/preferences/startupAppearance";
import { applyResolvedTheme } from "@/lib/preferences/resolvedTheme";
import { defaultSessionLength } from "@/lib/preferences/sessionLength";
import { getUiMessages } from "@/lib/uiMessages";
import { plan, type Topic } from "./CollectionTraining";
import type { GuestCollection } from "./guestLibrary";

type Props = {
  topic: Topic;
  busy: boolean;
  start: () => void;
  login: () => void;
  upgrade: () => void;
  games?: () => void;
  collections: readonly GuestCollection[];
  onSelect: (slug: string) => void;
  onWords: (startedOnly: boolean) => void;
  immersive?: boolean;
  children?: React.ReactNode;
};

// The root system listener continues to own media changes while reading or practising.
// A guest can change this device's appearance without writing an account preference.
function useGuestAppearance() {
  const [mode, setMode] = useState<StartupThemeMode>(() => {
    const initial = typeof document !== "undefined" && document.documentElement.dataset.startupThemeMode;
    return initial === "dark" || initial === "light" ? initial : "system";
  });
  const hint = typeof document !== "undefined" && document.documentElement.dataset.startupPalette;
  const palette = isPracticePalette(hint) ? hint : "lavender";

  function cycle() {
    const next = mode === "system" ? "light" : mode === "light" ? "dark" : "system";
    const root = document.documentElement;
    root.dataset.startupThemeMode = next;
    applyResolvedTheme(root, window.matchMedia("(prefers-color-scheme: dark)").matches);
    root.dataset.startupMode = root.classList.contains("dark") ? "dark" : "light";
    cacheStartupAppearance(palette, next);
    setMode(next);
  }
  return { mode, palette, cycle };
}

function publishedTraining(source: Pick<GuestCollection, "slug" | "title" | "language" | "level" | "count" | "art"> & {
  started?: number;
}): TrainingOverviewItem {
  return {
    id: source.slug,
    name: source.title,
    materialTitle: source.title,
    language: source.language,
    languageCode: source.language,
    sourceKind: "collection",
    readOnly: true,
    description: "",
    summary: "",
    completedToday: null,
    meaningCount: source.count,
    sessionSize: defaultSessionLength,
    cardFilter: "new",
    canLaunch: false,
    collection: {
      slug: source.slug, level: source.level, count: source.count,
      started: source.started, artUrl: source.art || "/icons/learning-cards.svg",
    },
  };
}

export function CollectionHome({ topic, busy, start, login, upgrade, games, collections, onSelect, onWords, immersive, children }: Props) {
  const language = useInterfaceLanguage();
  const { mode, palette, cycle } = useGuestAppearance();
  const library = Boolean(children) && !immersive;
  const { position, total } = plan(topic);
  const limited = topic.allowance?.remaining === 0;
  const active = {
    ...publishedTraining(topic), sessionSize: total,
    canLaunch: !limited && Boolean(topic.card) && total > position,
  };
  const languages = [...new Set([topic.language, ...collections.map(item => item.language)])];
  const alternatives = collections.filter(item => item.language === topic.language && item.slug !== topic.slug).map(publishedTraining);
  const showWords = () => onWords(false);

  return (
    <div className={`${theme.theme} contents`} data-colour-mode="app"
      data-practice-palette={palette} data-account-palette={palette}>
      <WordGamesContext.Provider value={games ? { active: false, onOpen: games } : null}>
        <AppFrame activeDestination={library ? "library" : "training"} interfaceLanguage={language}
          learningLanguage={languages.length > 1 && <LearningLanguageSwitcher
            locale={language} value={topic.language} languages={languages} disabled={busy || !!immersive}
            onChange={code => {
              const next = collections.find(item => item.language === code);
              if (next) onSelect(next.slug);
            }}/>}
          immersive={immersive} navigationDisabled={busy} utilitiesDisabled={busy} themePreference={mode}
          onCycleTheme={cycle} onOpenSettings={login}
          onNavigate={destination => {
            if (destination === "training") {
              if (library || immersive) onSelect(topic.slug);
            } else if (destination === "library") showWords();
            else login();
          }}>
          {children ?? <div className="flex h-full min-h-0 flex-col overflow-hidden" role="region"
            aria-label={getUiMessages(language).navigation.training} aria-busy={busy}
            onClickCapture={event => {
              // The shared progress and create buttons do not take disabled props.
              // Block activation without hiding the overview or blurring a focused search on refresh.
              if (!busy) return;
              event.preventDefault();
              event.stopPropagation();
            }}>
            {limited && <DailyExerciseLimit userId="visitor" language={language}
              resetsAt={topic.allowance?.resetsAt}
              onUpgrade={upgrade} />}
            <div className={viewport.viewport}>
              <div className={viewport.reading}>
                <ProductionArticleReading>
                  <TrainingOverview interfaceLanguage={language} compactRows launchPending={busy}
                    state={{
                      status: "ready", mainId: active.id, trainings: [active, ...alternatives],
                      availability: limited ? undefined : {
                        trainingId: active.id, status: "ready", dueToday: null, totalReviews: null,
                        stillNew: topic.card ? topic.count - (topic.started ?? 0) : 0,
                      },
                      resume: active.canLaunch && position > 0
                        ? { sessionId: active.id, trainingId: active.id, completed: position, total }
                        : undefined,
                    }}
                    onLaunch={start} onResume={start} onSelect={onSelect} onBrowseSource={showWords}
                    onEdit={login} onCreate={login} onRetry={start}
                    wordProgress={<>
                      {active.canLaunch && !topic.completed && !topic.gameCompleted && !topic.allowance?.used &&
                        <GuestIntroduction language={language} />}
                      <button type="button" className="min-h-11 text-sm underline" disabled={busy} onClick={login}>
                        {getInterfaceCatalog(language).features.guestCollection.loginTitle}
                      </button>
                      {topic.started !== undefined && <WordGlimpse
                        collection={{ title: topic.title, language: topic.language, started: topic.started, total: topic.count }}
                        onOpen={() => onWords(true)} />}
                    </>}
                  />
                </ProductionArticleReading>
              </div>
            </div>
          </div>}
        </AppFrame>
      </WordGamesContext.Provider>
    </div>
  );
}
