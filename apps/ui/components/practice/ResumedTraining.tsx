import React from "react";
import { BookOpen, ChevronRight, Clock, Play } from "lucide-react";
import { formatMessage, formatPluralMessage, getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { TrainingOverviewItem } from "./TrainingOverview";
import { collectionProgress, estimatedTime } from "./CollectionCover";
import { ProgressThread } from "./ui/ProgressThread";
import { useTrainingInteractions } from "./ui/TrainingInteractionPreferences";
import overview from "./trainingOverview.module.css";
import s from "./resumedTraining.module.css";

type Props = {
  language: OnboardingLanguage;
  item: TrainingOverviewItem;
  completed: number;
  total: number | null;
  pace?: number;
  pending: boolean;
  onResume: () => void;
  onBrowseEditorial?: (listId: string) => void;
  children: React.ReactNode;
};

export function ResumedTraining({ language, item, completed, total, pace, pending, onResume, onBrowseEditorial, children }: Props) {
  const { preferences } = useTrainingInteractions();
  const { ui, features } = getInterfaceCatalog(language);
  const copy = ui.trainingOverview;
  const { cover, meanings } = features.trainingCollections;
  const collection = item.collection;
  const listId = collection?.listId;
  const left = total === null ? null : total - completed;
  const time = left ? estimatedTime(language, left, pace) : "";
  const source = collection
    ? [formatMessage(cover.languageLevel, { language: item.language, level: collection.level }), features.editorialCatalog.tab]
    : [item.language, item.sourceLabel];

  return <div className={s.layout} data-collection={collection ? true : undefined}>
    <div className={overview.heroTop}>
      <span className={overview.eyebrow}>{source.filter(Boolean).join(" · ")}</span>
      {children}
    </div>
    <h2 lang={collection && item.name === item.materialTitle ? item.languageCode : undefined}>{item.name}</h2>
    {collection && <button type="button" className={s.collection}
      disabled={!listId || !onBrowseEditorial || pending}
      onClick={() => listId && onBrowseEditorial?.(listId)}>
      <BookOpen size={16} aria-hidden />
      <span className={s.label}>{ui.builderScope.collection}</span>
      <span className={s.size}>{formatPluralMessage(language, collection.count, meanings)}</span>
      {listId && onBrowseEditorial && <span className={s.open}>
        <span>{features.editorialCatalog.open}</span><ChevronRight size={15} aria-hidden />
      </span>}
    </button>}
    <div className={s.actions}>
      <div className={s.status}>
        <span>{left === null ? collectionProgress(language, completed, null) : formatPluralMessage(language, left, cover.cardsLeft)}</span>
        {time && <span className={s.duration}><Clock size={16} aria-hidden />{time}</span>}
      </div>
      {total !== null && <ProgressThread completed={completed} total={total} label={copy.sessionProgress}
        animated={preferences.animation && preferences.progressAnimation !== "off"} />}
      <button type="button" className={overview.start} disabled={pending || !item.canLaunch}
        data-onboarding="launch" onClick={onResume}>
        <Play size={16} fill="currentColor" aria-hidden />{copy.continue}
      </button>
    </div>
  </div>;
}
