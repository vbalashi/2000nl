"use client";

import actions from "@/components/training/DailyExerciseLimit.module.css";

import { ChevronRight } from "lucide-react";
import { GameInvitation } from "@/components/training/GameInvitation";
import { DailyExerciseLimit } from "@/components/training/DailyExerciseLimit";
import progress from "@/components/words/progress.module.css";
import Image from "next/image";
import styles from "@/components/auth/AccessCard.module.css";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import { BrandLogo } from "@/components/BrandLogo";
import { formatMessage, getInterfaceCatalog } from "@/lib/i18n/catalog";
import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import { CollectionAlternatives } from "./CollectionAlternatives";
import type { Topic } from "./CollectionTraining";

export function CollectionResult({ topic, home, openWords, openGames, saveAndSignIn }: {
  topic: Topic;
  home: () => void;
  openWords: () => void;
  openGames: () => void;
  saveAndSignIn: () => void;
}) {
  const language = useInterfaceLanguage();
  const { features: { guestCollection: copy, trainingSetup, trainingCollections }, ui } = getInterfaceCatalog(language);
  const limited = topic.allowance?.remaining === 0;
  const art = topic.art;
  return <div className={`${theme.theme} ${styles.page}`} data-colour-mode="app">
    <main className="mx-auto flex min-h-full max-w-lg flex-col py-4">
      <BrandLogo className="mx-4 mb-4 text-xl font-medium" accentClassName="text-inherit"/>
      {limited ? <DailyExerciseLimit userId="visitor" language={language} completed={topic.allowance?.used} resetsAt={topic.allowance?.resetsAt}
        onExit={home} onUpgrade={()=>window.location.assign(`/pricing?language=${language}`)} onSave={saveAndSignIn}>
        <button type="button" className={progress.result} onClick={openWords}>
          <span className={progress.resultArt}><Image alt="" src={art || "/icons/learning-cards.svg"} width={62} height={62} unoptimized/></span>
          <span className={progress.resultDetails}>
            <strong className="text-[var(--practice-text)]">{topic.title}</strong>
            <span className={progress.resultLine}>{formatMessage(trainingCollections.cover.startedProgress,
              {started:topic.started??0,total:topic.count})}</span>
          </span>
          <ChevronRight size={17} aria-hidden className="rtl:rotate-180"/>
        </button>
        {topic.gamesAvailable && <GameInvitation language={language} slug={topic.slug}
          open={openGames}/>}
      </DailyExerciseLimit> : <section className="m-auto space-y-5 text-center">
        <h1>{ui.trainingOverview.nothingDue}</h1>
        <button className={actions.primary} onClick={saveAndSignIn}>{copy.save}</button>
        <button className={actions.secondary} onClick={home}>{trainingSetup.dailyExerciseBack}</button>
        <CollectionAlternatives language={language} signedIn={false}/>
      </section>}
    </main>
  </div>;
}
