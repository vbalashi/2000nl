"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Folder, LibraryBig, List, RotateCcw } from "lucide-react";
import { ExercisePicker } from "./exercisePicker";
import pickerRu from "./picker.ru.json";
import pickerEn from "./picker.en.json";
import pickerStyle from "./picker.module.css";
import { gameIcon } from "./gameIcons";
import { IconAction } from "@/components/practice/ui/IconAction";
import { OverviewScroll } from "@/components/practice/ui/OverviewScroll";
import { PracticePanel } from "@/components/practice/ui/PracticePanel";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import { FeaturedStory } from "./FeaturedStory";
import type strings from "./en.json";
import type { GameLibraryRequest } from "./library";
import { matchesMeaning, playableWordIds, selectedEntryIds } from "./matchedEntries";
import { prepareQuestion, type Catalog, type Item, type Language, type Pack, type Rating, type Round } from "./model";
import { initialMaterial, MaterialPicker, type GameLibrary, type Material, type PickerPosition } from "./picker";
import { reserveGames } from "./pickerPlan";
import { dayKey, nextRound, packProgress, type Progress } from "./progress";
import { useTrainingInteractions } from "@/components/practice/ui/TrainingInteractionPreferences";
import { ReviewList } from "./review";
import { GameSession } from "./session";
import s from "./games.module.css";

type MaterialPanel = {
  kind: "material";
  choosing: boolean;
  scope?: boolean;
  position?: PickerPosition;
  direction?: "forward" | "back";
};
type MaterialDraft = { choosing: boolean; selected: string[]; position?: PickerPosition };
type Panel = MaterialPanel
  | { kind: "stories" | "review" } | { kind: "exercise"; group: string };

export function GamesPreview({
  language,
  content,
  text: t,
  progress,
  userId,
  onAnswer,
  library,
  initialSource,
  onClose,
  onPlayingChange,
  onOpenLibrary,
  onLibraryChanged,
  onRequestLibrary,
  loadingLibrary = false,
  returnTo,
}: {
  language: Language;
  content: Catalog;
  text: typeof strings;
  progress: Progress;
  userId: string;
  onAnswer: (item: Item, grade: Rating, retry: boolean) => void;
  library?: GameLibrary;
  initialSource?: { scope?: boolean; collectionId?: string };
  onClose?: () => void;
  onPlayingChange?: (playing: boolean) => void;
  onOpenLibrary?: () => void;
  onLibraryChanged?: () => void;
  onRequestLibrary?: (request: GameLibraryRequest) => void;
  loadingLibrary?: boolean;
  returnTo?: "library";
}) {
  const { preferences: { defaultSessionSize } } = useTrainingInteractions();
  const { packs, items } = content;
  const [panel, setPanel] = useState<Panel | null>(initialSource ? { kind: "material", choosing: true, scope: initialSource.scope } : null);
  const [round, setRound] = useState<Round | null>(null);
  const [lastStory, setLastStory] = useState<{ id: string; initialSeen?: number }>();
  const [material, setMaterial] = useState<Material>(() => initialSource?.collectionId
    ? { ...initialMaterial, source: "collections", collections: [initialSource.collectionId] }
    : initialSource?.scope
      ? { ...initialMaterial, source: "words" }
      : initialMaterial);
  const [preferred, setPreferred] = useState<string[]>([]);
  // A dismissed setup can be resumed within this Games visit. No draft is written to storage.
  const drafts = useRef<Partial<Record<Material["source"], MaterialDraft>>>({});
  const pickerPosition = useRef<PickerPosition>();
  const step = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const catalogTop = useRef(0);
  const returnToMaterial = useRef(false);
  const number = useRef(0);

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = round ? 0 : catalogTop.current;
  }, [round]);

  const scoped = panel?.kind === "material" && !!panel.scope;
  useEffect(() => {
    if (scoped || panel?.kind !== "material" || !onRequestLibrary || material.source === "gameMaterial") return;
    onRequestLibrary(material.source === "words"
      ? { kind: "words" }
      : { kind: "collections", ids: material.collections });
  }, [material.source, material.collections, onRequestLibrary, panel?.kind, scoped]);

  const direction = panel?.kind === "material" ? panel.direction : undefined;
  useLayoutEffect(() => {
    if (direction) step.current?.focus({ preventScroll: true });
  }, [direction]);

  const stats = (pack: Pack) => packProgress(progress, pack.items);
  const groupName = (id: string) => t.groups[id as keyof typeof t.groups] ?? id;
  const firstPack = (list: Pack[]) => list.find((pack) => {
    const { seen, total } = stats(pack);
    return seen > 0 && seen < total;
  }) ?? list.find((pack) => stats(pack).seen < pack.items.length) ?? list[0];
  const groups = Object.keys(packs).filter((key) => key !== "stories" && packs[key].length > 0);
  const stories = packs.stories ?? [];
  const story = stories.find((pack) => pack.id === lastStory?.id && stats(pack).seen < pack.items.length) ??
    firstPack(stories);
  const storyProgress = story ? stats(story) : undefined;
  const storyExample = story ? sample(story) : undefined;
  const today = dayKey();
  const difficult = Object.values(progress.difficult)
    .filter((entry) => items[entry.id])
    .sort((a, b) => Number(a.day === today) - Number(b.day === today) ||
      Math.max(a.at, progress.replayed[a.id] ?? 0) - Math.max(b.at, progress.replayed[b.id] ?? 0));

  const selectionMade = scoped ? !!library?.scope
    : material.source === "words" ? material.words.length > 0 : material.collections.length > 0;
  const preparingMaterial = panel?.kind === "material" && panel.choosing && !!library && selectionMade && !loadingLibrary;
  const selectedEntries = !preparingMaterial ? new Set<string>()
    : scoped ? new Set(library?.scope?.entryIds) : selectedEntryIds(library, material);
  const gameOptions = preparingMaterial ? groups.flatMap((id) => {
    const ids = [...new Set(packs[id].flatMap((pack) => pack.items))].filter((questionId) => {
      const question = items[questionId];
      return !!question && matchesMeaning(question, content.bindings?.[questionId], selectedEntries);
    });
    const count = new Set(ids.map((questionId) => items[questionId].key)).size;
    return count ? [{ id, count, ids }] : [];
  }) : [];
  const selected = preferred.filter(id => gameOptions.some(option => option.id === id));
  const activeOptions = selected.length ? gameOptions.filter(({ id }) => selected.includes(id)) : gameOptions;
  const playable = library && material.source === "words" && gameOptions.length && material.words.length > 1
    ? playableWordIds(library, gameOptions.flatMap(({ ids }) => ids), content.bindings)
    : undefined;
  const { ids: customIds, conflicts } = planMaterial();

  function sample(pack: Pack) {
    const questionId = pack.items.find((id) => !Object.hasOwn(progress.seen, id)) ?? pack.items[0];
    const question = items[questionId];
    return question?.prompt.replace("___", "…");
  }
  function begin(next: Round) {
    if (!next.questions.length) return;
    if (!round) {
      // Returning from another exercise must not replay the previous story animation.
      if (next.storyOffset === undefined && lastStory) setLastStory({ id: lastStory.id });
      catalogTop.current = scroll.current?.scrollTop ?? 0;
      returnToMaterial.current = panel?.kind === "material";
    }
    number.current++;
    setPanel(null);
    setRound({ ...next, questions: next.questions.map(prepareQuestion) });
    if (!round) onPlayingChange?.(true);
  }
  function openPack(pack: Pack, title = pack.title, replayStart = 0) {
    const position = stories.indexOf(pack);
    const isStory = position >= 0;
    const counts = isStory ? stats(pack) : undefined;
    const replay = counts && counts.seen === counts.total;
    const ids = replay ? pack.items.slice(replayStart, replayStart + defaultSessionSize)
      : nextRound(progress, pack.items, defaultSessionSize);
    // A round can be shorter than the remaining story. Keep its absolute starting point.
    const offset = replay ? replayStart : counts?.seen;
    const end = (offset ?? 0) + ids.length;
    if (counts) setLastStory({ id: pack.id, initialSeen: counts.seen });
    begin({
      title,
      pack,
      questions: ids.map((id) => items[id]).filter(Boolean),
      alternate: false,
      retry: false,
      nextStory: counts && end >= counts.total ? stories[position + 1] : undefined,
      // First-pass progress is already complete during a replay.
      nextReplayOffset: replay && end < counts.total ? end : undefined,
      storyOffset: offset,
      storyTotal: counts?.total,
    });
  }
  function openMaterial(source: "words" | "collections") {
    const draft = drafts.current[source];
    pickerPosition.current = draft?.position;
    setMaterial((previous) => ({ ...previous, source }));
    setPreferred(draft?.selected ?? []);
    setPanel({ kind: "material", choosing: draft?.choosing ?? false, position: draft?.position });
  }
  function focusMaterial() {
    requestAnimationFrame(() => {
      scroll.current?.querySelector<HTMLButtonElement>(`[data-material="${material.source}"]`)?.focus({ preventScroll: true });
    });
  }
  function closePanel() {
    if (scoped && onClose) return onClose();
    setPanel(null);
    if (panel?.kind === "material") {
      drafts.current[material.source] = { choosing: panel.choosing, selected: preferred, position: pickerPosition.current };
      focusMaterial();
    }
  }
  function review(entries: typeof difficult) {
    begin({
      title: t.difficult,
      questions: entries.slice(0, defaultSessionSize).map(({ id }) => items[id]),
      alternate: true,
      retry: false,
    });
  }
  function planMaterial() {
    if (!activeOptions.length) return { ids: [], conflicts: [] };
    const limit = defaultSessionSize;
    if (selected.length > limit) return { ids: [], conflicts: [] };
    const available = new Set(activeOptions.flatMap(({ ids }) => ids));
    const overdue = difficult.filter((entry) => entry.day < today && available.has(entry.id)).slice(0, 2);
    const ids: string[] = [];
    const keys = new Set<string>();
    function add(id: string) {
      if (ids.length >= limit || keys.has(items[id].key)) return;
      ids.push(id);
      keys.add(items[id].key);
    }
    const queues = activeOptions.map(({ ids: pool }) => {
      const pending = pool.filter((id) => !Object.hasOwn(progress.seen, id));
      const seen = pool
        .filter((id) => Object.hasOwn(progress.seen, id))
        .sort((a, b) => (progress.replayed[a] ?? 0) - (progress.replayed[b] ?? 0));
      return [...pending, ...seen];
    });
    if (selected.length) {
      const reserved = reserveGames(queues, (id) => items[id].key);
      if (reserved.conflicts.length) {
        return { ids: [], conflicts: reserved.conflicts.map((game) => activeOptions[game].id) };
      }
      reserved.ids.forEach(add);
    }
    overdue.forEach(({ id }) => add(id));
    const offset = progress.turn % queues.length;
    const rotated = queues.slice(offset).concat(queues.slice(0, offset));
    for (let i = 0; i < Math.max(...rotated.map((queue) => queue.length)) && ids.length < limit; i++) {
      for (const queue of rotated) if (queue[i]) add(queue[i]);
    }
    return { ids, conflicts: [] };
  }
  function startMaterial() {
    // The changes pack explains the original sentence verbatim in older catalogues.
    const changes = activeOptions.find(option => option.id === "changes")?.ids;
    const alternateIds = new Set(customIds.filter(id =>
      items[id].retry && (!changes?.includes(id) || items[id].retryFeedbackCompatible === true) &&
      Object.hasOwn(progress.seen, id) && !Object.hasOwn(progress.replayed, id)
    ));
    delete drafts.current[material.source];
    const collection = material.source === "collections" && material.collections.length === 1
      ? library?.collections.find(({ id }) => id === material.collections[0])?.name : undefined;
    begin({
      title: collection ?? (selected.length === 1 ? groupName(selected[0]) : t.personalTitle),
      questions: customIds.map((id) => items[id]),
      alternateIds,
      alternate: false,
      retry: false,
    });
  }

  const materialTitle = material.source === "words" ? t.wordEntry : t.collectionEntry;
  const panelTitle = panel?.kind === "material"
    ? (panel.choosing ? (language === "ru" ? pickerRu : pickerEn).title : materialTitle)
    : panel?.kind === "exercise" ? groupName(panel.group)
    : panel?.kind === "review" ? t.difficult : t.allStories;
  const panelPacks = panel?.kind === "stories" ? stories : panel?.kind === "exercise" ? packs[panel.group] : [];
  const activePack = round?.pack;
  const next = round?.nextStory;
  const activeProgress = activePack && stats(activePack);
  const canContinue = activePack && activeProgress && (activeProgress.seen < activeProgress.total || round?.nextReplayOffset !== undefined);

  return (
    <div className={theme.theme + " " + s.surface} lang={language} data-colour-mode="app">
      {/* Mount the catalog with its own padding before restoring its scroll position. */}
      {round ? (
        <div ref={scroll} className={s.scroll}>
          <GameSession
            key={number.current}
            text={t}
            round={round}
            language={language}
            onAnswer={(item, grade) => onAnswer(item, grade, round.retry)}
            returnLabel={initialSource?.scope ? t.returns.library : undefined}
            onClose={() => {
              if (initialSource?.scope && onClose) return onClose();
              setRound(null);
              onPlayingChange?.(false);
              if (returnToMaterial.current) focusMaterial();
            }}
            onRetry={(questions) => begin({ ...round, questions, retry: true, alternate: !round.alternate })}
            onContinue={next ? () => openPack(next) : canContinue ? () => openPack(activePack, round.title, round.nextReplayOffset) : undefined}
          />
        </div>
      ) : (
        <div key="catalog" className={s.home}>
          <h1 className={s.sr}>{t.title}</h1>
          <OverviewScroll scrollRef={scroll} label={t.title} hero={<>
            {returnTo && onClose && (
              <button type="button" className={s.sectionBack} onClick={onClose}>
                <ChevronLeft size={17} aria-hidden="true" /> {t.returns[returnTo]}
              </button>
            )}
            {story && storyProgress && (
              <FeaturedStory key={story.id} story={story} storyCount={stories.length} example={storyExample}
                progress={storyProgress} initialSeen={lastStory?.id === story.id ? lastStory.initialSeen : undefined}
                language={language} text={t} onOpen={() => openPack(story)} onBrowse={() => setPanel({ kind: "stories" })} />
            )}
          </>}>
            <section className={s.personal} aria-labelledby="games-personal">
              <h2 id="games-personal">{t.personalTitle}</h2>
              <div className={s.materialOptions}>
                <button type="button" onClick={() => openMaterial("collections")} data-material="collections">
                  <Folder size={19} aria-hidden="true" />{t.collectionEntry}<ChevronRight size={15} aria-hidden="true" />
                </button>
                <button type="button" onClick={() => openMaterial("words")} data-material="words">
                  <LibraryBig size={19} aria-hidden="true" />{t.wordEntry}<ChevronRight size={15} aria-hidden="true" />
                </button>
              </div>
            </section>
            {!!difficult.length && (
              <section className={s.reviewCard} aria-labelledby="games-difficult">
                <h2 id="games-difficult">{t.difficult}</h2>
                <div className={s.reviewActions}>
                  <button type="button" className={s.textButton} onClick={() => setPanel({ kind: "review" })}>
                    {t.viewQuestions} · {difficult.length}<ChevronRight size={15} aria-hidden="true" />
                  </button>
                  <button type="button" className={s.textButton} onClick={() => review(difficult)}>
                    <RotateCcw size={16} aria-hidden="true" />
                    {t.repair} · {Math.min(difficult.length, defaultSessionSize)}
                  </button>
                </div>
              </section>
            )}
            {!!groups.length && (
              <section className={s.exercises} aria-labelledby="games-exercises">
                <h2 id="games-exercises">{t.exercises}</h2>
                <div className={s.catalogGrid}>
                  {groups.map((id) => {
                    const Icon = gameIcon(id);
                    const pack = firstPack(packs[id]);
                    return (
                      <div className={s.gameTile} key={id}>
                        <button type="button" className={s.gameOpen} onClick={() => openPack(pack, groupName(id))} data-game={id}>
                          <span className={s.gameIcon}><Icon size={21} aria-hidden="true" /></span>
                          <span className={s.gameLabel}>
                            <strong>{groupName(id)}</strong>
                            <small lang="nl">{sample(pack)}</small>
                          </span>
                        </button>
                        {packs[id].length > 1 && (
                          <IconAction className={s.openSets} label={t.topics + " · " + groupName(id)} onClick={() => setPanel({ kind: "exercise", group: id })}>
                            <List size={17} aria-hidden="true" />
                          </IconAction>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </OverviewScroll>
        </div>
      )}
      {panel && (
        <PracticePanel language={language} onClose={closePanel} title={panelTitle}>
          {panel.kind === "material" ? (
            <div className={pickerStyle.step} key={panel.choosing ? "exercises" : "source"} ref={step}
              data-direction={direction} role="group" aria-label={panelTitle} tabIndex={-1}>
              {panel.choosing ? (
                <ExercisePicker
                  text={t}
                  language={language}
                  userId={userId}
                  material={material}
                  library={library}
                  loading={loadingLibrary}
                  playable={playable}
                  options={gameOptions}
                  selected={selected}
                  maxTypes={defaultSessionSize}
                  total={new Set(gameOptions.flatMap(({ ids }) => ids.map(id => items[id].key))).size}
                  roundSize={customIds.length}
                  conflict={conflicts.length ? t.conflictingGames + " — " + conflicts.map(groupName).join(", ") : undefined}
                  onChange={setPreferred}
                  onLibraryChanged={onLibraryChanged}
                  onBack={scoped ? closePanel : () => setPanel({ ...panel, choosing: false, direction: "back" })}
                  onStart={startMaterial}
                />
              ) : (
                <MaterialPicker
                  language={language}
                  text={t}
                  library={library}
                  loading={loadingLibrary}
                  material={material}
                  onOpenLibrary={onOpenLibrary}
                  position={panel.position}
                  onPosition={(position) => { pickerPosition.current = position; }}
                  onNext={(position) => {
                    pickerPosition.current = position;
                    setPanel({ kind: "material", choosing: true, direction: "forward", position });
                  }}
                  onChange={(selection) => {
                    setMaterial(selection);
                    if (selection.source === "words" && !selection.words.length) setPreferred([]);
                  }}
                />
              )}
            </div>
          ) : (
            <div className={s.panelBody}>
              {panel.kind === "review" ? (
                <ReviewList limit={defaultSessionSize} entries={difficult} items={items} language={language} text={t} onReview={review} />
              ) : (
                <div className={s.list}>
                  {panelPacks.map((pack) => {
                    const counts = stats(pack);
                    return (
                      <button type="button" className={s.row} key={pack.id} onClick={() => openPack(pack)} data-pack={pack.id}>
                        <span>
                          <strong>{pack.title}</strong>
                          {pack.description && <small>{pack.description}</small>}
                        </span>
                        <span className={s.count}>{counts.seen} / {counts.total}</span>
                        <ChevronRight size={15} aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </PracticePanel>
      )}
    </div>
  );
}
