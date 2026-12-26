"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Folder, LibraryBig, List } from "lucide-react";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { WordGamesContext, type GameSection } from "@/components/navigation/WordGamesContext";
import storageRu from "./storage.ru.json";
import storageEn from "./storage.en.json";
import { WaitingStars } from "@/components/words/WaitingStars";
import { LearningSource } from "./LearningSource";
import { GamesHome } from "./GamesHome";
import { PackBrowser } from "./PackBrowser";
import { gamesCopy } from "./homeCopy";
import { dictionaryOptions, gameGroupName } from "./dictionaryOptions";
import { useDictionaryGames, useDictionaryReview, type DictionaryGames } from "./useDictionaryGames";
import { materialOptions } from "./materialOptions";
import { ExercisePicker } from "./exercisePicker";
import pickerRu from "./picker.ru.json";
import pickerEn from "./picker.en.json";
import pickerStyle from "./picker.module.css";
import { PracticePanel } from "@/components/practice/ui/PracticePanel";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import type strings from "./en.json";
import type { GameLibraryRequest } from "./library";
import { playableWordIds, selectedEntryIds } from "./matchedEntries";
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
  | { kind: "sources" | "review" };

export function GamesPreview({
  language,
  content: base,
  text: t,
  progress,
  userId,
  onAnswer,
  library,
  initialSource,
  allEntries,
  onReload,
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
  onAnswer: (item: Item, grade: Rating, retry: boolean, value?: string) => void;
  library?: GameLibrary;
  initialSource?: { scope?: boolean; collectionId?: string; topic?: { name: string; ids: string[] } };
  allEntries?: string[] | null;
  onReload?: () => void;
  onClose?: () => void;
  onPlayingChange?: (playing: boolean) => void;
  onOpenLibrary?: () => void;
  onLibraryChanged?: () => void;
  onRequestLibrary?: (request: GameLibraryRequest) => void;
  loadingLibrary?: boolean;
  returnTo?: "library" | "progress";
}) {
  const { preferences: { defaultSessionSize: preferredSize, animation } } = useTrainingInteractions();
  const remaining = progress.allowance?.remaining;
  const defaultSessionSize = Math.max(1, Math.min(preferredSize, remaining ?? preferredSize));
  const messages = language === "ru" ? storageRu : storageEn;
  const limitNote = remaining === 0 && progress.allowance ? messages.reset.replace("{time}",
    new Intl.DateTimeFormat(language, {dateStyle:"medium", timeStyle:"short"}).format(new Date(progress.allowance.resetsAt))) : null;
  const { packs } = base;
  const copy = gamesCopy(language);
  const picker = language === "ru" ? pickerRu : pickerEn;
  const topic = initialSource?.topic;
  const navigation = React.useContext(WordGamesContext);
  const [localSection, selectLocal] = useState<GameSection | null>(null);
  const browse = navigation?.section ?? localSection;
  const setBrowse = navigation?.navigateSection ?? selectLocal;
  const previous = useRef<GameSection | null>(null);
  const returnSection = useRef<GameSection | null>(null);
  const [outgoing, setOutgoing] = useState<GameSection | null>(null);
  const packTop = useRef(0);
  const [group, setGroup] = useState("plural");
  const [home, setHome] = useState<{name: string; entries: Set<string>; learning?: Set<string>; dictionary?: DictionaryGames; inside?: boolean}>();
  const [inside, setInside] = useState(false);
  const [homeTypes, setHomeTypes] = useState<string[]>([]);
  const [panel, setPanel] = useState<Panel | null>(initialSource && !topic ? { kind: "material", choosing: true, scope: initialSource.scope } : null);
  const [round, setRound] = useState<Round | null>(null);
  const [lastStory, setLastStory] = useState<string>();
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
  const startedTopic = useRef(false);
  const reviewKeys = useRef<string[]>([]);
  const personal = useRef(false);
  const number = useRef(0);

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = round ? 0 : catalogTop.current;
  }, [round]);

  useLayoutEffect(() => {
    const from = previous.current;
    if (from === browse) return;
    previous.current = browse;
    if (round) {
      // A jump across several history entries can also leave the whole section.
      setRound(null);
      onPlayingChange?.(false);
    }
    const animate = animation && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    // Keep the same list mounted until its reverse animation has finished.
    if (!animate || round) setOutgoing(null);
    else if (browse) setOutgoing(browse);
    returnSection.current = browse ? null : from;
  }, [browse, animation, round, onPlayingChange]);

  useLayoutEffect(() => {
    // Back from a running pack remounts the catalog in a second commit.
    if (round || browse || !returnSection.current) return;
    const target = scroll.current?.querySelector<HTMLButtonElement>(`[data-section="${returnSection.current}"]`);
    returnSection.current = null;
    target?.focus({ preventScroll: true });
  }, [round, browse]);

  const scoped = panel?.kind === "material" && !!panel.scope;
  function showMaterial() {
    if (panel?.kind === "material") setPanel({ ...panel, choosing: false, direction: "back" });
  }
  // These steps reuse the same panel, so its native dismiss only covers the root.
  useBackLayer(!initialSource && panel?.kind === "material", () => {
    saveMaterialDraft();
    setPanel({ kind: "sources" });
  }, 1);
  useBackLayer(panel?.kind === "material" && panel.choosing && !scoped, showMaterial, 2);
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
  const groupName = (id: string) => gameGroupName(id, language, t.groups);
  const firstPack = (list: Pack[]) => list.find((pack) => {
    const { seen, total } = stats(pack);
    return seen > 0 && seen < total;
  }) ?? list.find((pack) => stats(pack).seen < pack.items.length) ?? list[0];
  const stories = packs.stories ?? [];
  const story = stories.find((pack) => pack.id === lastStory && stats(pack).seen < pack.items.length) ??
    firstPack(stories);
  const today = dayKey();
  const selectionMade = scoped ? !!library?.scope
    : material.source === "words" ? material.words.length > 0 : material.collections.length > 0;
  const preparingMaterial = panel?.kind === "material" && panel.choosing && !!library && selectionMade && !loadingLibrary;
  const editing = panel?.kind === "material";
  const homeLoading = !initialSource && !home && !!onReload && allEntries === undefined;
  const homeFailed = !initialSource && !home && allEntries === null;
  const homeEntries = topic ? new Set(topic.ids) : home?.entries ?? (allEntries ? new Set(allEntries) : undefined);
  const selectedEntries = !editing ? homeEntries
    : !preparingMaterial ? new Set<string>()
    : scoped ? new Set(library?.scope?.entryIds) : selectedEntryIds(library, material);
  const learning = editing ? undefined : home?.learning;
  const extra = useDictionaryGames(userId, preparingMaterial && !!onRequestLibrary, library, selectedEntries);
  const dictionary = editing ? extra.data : home?.dictionary;
  const expanded = dictionary && dictionaryOptions(base, dictionary, editing ? inside : !!home?.inside);
  const content = expanded?.catalog ?? base;
  const restored = useDictionaryReview(userId, !initialSource && !editing && !home, progress);
  const items = {...content.items, ...restored};
  const gameOptions = (!editing && (homeLoading || homeFailed)) || extra.loading ? []
    : expanded?.choices ?? materialOptions(base, selectedEntries, learning);
  const reviewIds = learning && new Set(gameOptions.flatMap(option => option.ids));
  const difficult = Object.values(progress.difficult)
    .filter((entry) => items[entry.id] && (!reviewIds || reviewIds.has(entry.id)))
    .sort((a, b) => Number(a.day === today) - Number(b.day === today) ||
      Math.max(a.at, progress.replayed[a.id] ?? 0) - Math.max(b.at, progress.replayed[b.id] ?? 0));
  const selected = (editing ? preferred : homeTypes).filter(id => gameOptions.some(option => option.id === id));
  const activeOptions = selected.length ? gameOptions.filter(({ id }) => selected.includes(id)) : gameOptions;
  const playable = library && material.source === "words" && gameOptions.length && material.words.length > 1
    ? playableWordIds(library, gameOptions.flatMap(({ ids }) => ids), content.bindings)
    : undefined;
  const { ids: customIds, conflicts } = planMaterial();

  // Play on a Progress topic is a direct launch. Never substitute the entire
  // Library for a topic with no playable questions, even during a refresh.
  useLayoutEffect(() => {
    if (remaining === 0) return;
    if (!topic || startedTopic.current || !customIds.length) return;
    startedTopic.current = true;
    startMaterial();
  });

  function begin(next: Round) {
    if (!next.retry && remaining !== undefined) next = {...next, questions: next.questions.slice(0, remaining)};
    if (!next.questions.length) return;
    if (!round && !browse) catalogTop.current = scroll.current?.scrollTop ?? 0;
    if (!next.retry) {
      reviewKeys.current = next.questions.map(item => item.key).filter(key => Object.hasOwn(progress.difficult, key));
      personal.current = !!next.alternateIds;
    }
    number.current++;
    setPanel(null);
    setRound({ ...next, questions: next.questions.map(prepareQuestion) });
    onPlayingChange?.(true);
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
    if (counts) setLastStory(pack.id);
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
    setPreferred(draft?.selected ?? homeTypes);
    setPanel({ kind: "material", choosing: draft?.choosing ?? false, position: draft?.position });
  }
  function closePanel() {
    if (initialSource && onClose) return onClose();
    saveMaterialDraft();
    setPanel(null);
  }
  function saveMaterialDraft() {
    if (panel?.kind === "material") {
      drafts.current[material.source] = { choosing: panel.choosing, selected: preferred, position: pickerPosition.current };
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
    const words = new Set<string>();
    const spelling = (id: string) => items[id].word.normalize("NFC").toLowerCase().trim();
    function add(id: string) {
      if (ids.length >= limit || keys.has(items[id].key)) return;
      ids.push(id);
      keys.add(items[id].key);
      words.add(spelling(id));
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
    // Give each spelling a turn before asking about another property of it.
    // Keep new questions ahead of ordinary replays and preserve group rotation.
    const depth = Math.max(...rotated.map(queue => queue.length));
    for (const replay of [false, true]) {
      const repeated: string[] = [];
      for (let i = 0; i < depth && ids.length < limit; i++) {
        for (const queue of rotated) {
          const id = queue[i];
          if (!id || keys.has(items[id].key) || Object.hasOwn(progress.seen, id) !== replay) continue;
          if (words.has(spelling(id))) repeated.push(id);
          else add(id);
        }
      }
      for (const id of repeated) add(id);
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
    if (editing) delete drafts.current[material.source];
    const collection = material.source === "collections" && material.collections.length === 1
      ? library?.collections.find(({ id }) => id === material.collections[0])?.name : undefined;
    const name = scoped ? copy.library : editing ? collection ?? t.selectedWords + " · " + material.words.length : home?.name;
    if (editing && !initialSource && selectedEntries) {
      setHome({name: name ?? t.personalTitle, entries: selectedEntries, dictionary, inside});
      setHomeTypes(selected);
    }
    begin({
      title: topic?.name ?? name ?? (selected.length === 1 ? groupName(selected[0]) : picker.mix),
      questions: customIds.map((id) => items[id]),
      alternateIds,
      alternate: false,
      retry: false,
    });
  }

  const materialTitle = material.source === "words" ? t.wordEntry : t.collectionEntry;
  const panelTitle = panel?.kind === "material"
    ? (panel.choosing ? (language === "ru" ? pickerRu : pickerEn).title : materialTitle)
    : panel?.kind === "review" ? t.difficult : t.material;
  const activePack = round?.pack;
  const next = round?.nextStory;
  const activeProgress = activePack && stats(activePack);
  const canContinue = activePack && activeProgress && (activeProgress.seen < activeProgress.total || round?.nextReplayOffset !== undefined);

  const cleared = reviewKeys.current.filter(key => !Object.hasOwn(progress.difficult, key)).length;
  const conflict = conflicts.length ? t.conflictingGames + " — " + conflicts.map(groupName).join(", ") : undefined;
  const summaryNote = limitNote ? <p role="status">{messages.limit}. {limitNote}</p> : !activePack && reviewKeys.current.length
    ? [copy.cleared(cleared), copy.remaining(difficult.length)].join(" · ") : undefined;
  const section = browse ?? outgoing;
  const another = !initialSource && personal.current && !!customIds.length;
  function returnHome() {
    setBrowse(null);
    setRound(null);
    onPlayingChange?.(false);
  }
  if (!round && limitNote) return (
    <div className={theme.theme + " " + s.surface} lang={language} data-colour-mode="app">
      <section className="m-auto max-w-sm space-y-4 rounded-2xl bg-[var(--practice-surface)] p-6 text-center">
        <h2 className="text-xl font-semibold">{messages.limit}</h2>
        <p role="status">{limitNote}</p>
        <button className="min-h-12 w-full rounded-xl bg-[var(--practice-accent)] text-[var(--practice-on-accent)]"
          onClick={onClose}>{returnTo ? t.returns[returnTo] : messages.back}</button>
      </section>
    </div>
  );
  return (
    <div className={theme.theme + " " + s.surface} lang={language} data-colour-mode="app" data-motion={animation ? "enabled" : undefined}>
      {/* Mount the catalog with its own padding before restoring its scroll position. */}
      {round ? (
        <div ref={scroll} className={s.scroll}>
          <GameSession
            key={number.current}
            localRound={!initialSource}
            text={t}
            round={round}
            language={language}
            onAnswer={(item, grade, value) => item.dictionary ? onAnswer(item, grade, round.retry, value) : onAnswer(item, grade, round.retry)}
            returnLabel={returnTo ? t.returns[returnTo] : browse === "sets" ? t.gameMaterial : browse === "stories" ? t.storyList : undefined}
            summaryNote={summaryNote}
            continueLabel={another ? copy.again : undefined}
            packSummary={activeProgress && {
              completed: round.storyOffset === undefined ? activeProgress.seen : round.storyOffset + round.questions.length,
              total: activeProgress.total,
              onHome: returnHome,
              onFinish: () => onPlayingChange?.(false),
            }}
            onClose={() => {
              if (initialSource && onClose) return onClose();
              setRound(null);
              onPlayingChange?.(false);
            }}
            onRetry={(questions) => begin({ ...round, questions, retry: true, alternate: !round.alternate })}
            onContinue={limitNote ? undefined : next ? () => openPack(next) : canContinue ? () => openPack(activePack, round.title, round.nextReplayOffset) : another ? startMaterial : undefined}
          />
        </div>
      ) : initialSource ? (
        <div className={s.home}>
          {topic && !customIds.length && <p role="status">{t.empty}</p>}
          {topic && <button className={s.sectionBack} type="button" onClick={onClose}>{t.returns.progress}</button>}
        </div>
      ) : (
        <div className={s.stack}>
          <div className={s.catalog} aria-hidden={!!browse} ref={node => { node?.toggleAttribute("inert", !!browse); }}>
            <GamesHome language={language} text={t} content={content} options={gameOptions}
              selected={selected} limit={defaultSessionSize} onSelect={setHomeTypes} progress={progress} difficulty={difficult}
              questions={customIds} material={home?.name} story={story} scrollRef={scroll}
              message={homeLoading ? <WaitingStars /> : homeFailed ? t.libraryUnavailable
                : learning && !gameOptions.length ? copy.emptyLearning : conflict}
              onReload={homeFailed ? onReload : undefined} onStart={startMaterial}
              onBrowse={page => {
                if (page === "sets" || page === "stories") {
                  if (page === "sets") setGroup(selected[0] ?? "plural");
                  catalogTop.current = scroll.current?.scrollTop ?? 0;
                  packTop.current = 0;
                  setBrowse(page);
                } else setPanel({kind: page});
              }} />
          </div>
          {section && (
            <div className={s.section} key={section} aria-hidden={!browse}
              ref={node => { node?.toggleAttribute("inert", !browse); }}
              onAnimationEnd={event => {
                if (!browse && event.target === event.currentTarget) setOutgoing(null);
              }}>
              <PackBrowser content={content} progress={progress} language={language} size={defaultSessionSize}
                stories={section === "stories"} group={section === "stories" ? story?.id ?? "" : group}
                initialTop={packTop.current} onScroll={top => { packTop.current = top; }}
                onGroup={setGroup} onOpen={pack => openPack(pack)} onBack={() => setBrowse(null)} />
            </div>
          )}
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
                  loading={loadingLibrary || extra.loading}
                  unavailable={extra.unavailable}
                  inside={inside}
                  onInside={dictionary?.questions.some(q => q.partnerEntryId && !dictionary.entryIds.includes(q.partnerEntryId))
                    ? setInside : undefined}
                  playable={playable}
                  options={gameOptions}
                  selected={selected}
                  maxTypes={defaultSessionSize}
                  total={new Set(gameOptions.flatMap(({ ids }) => ids.map(id => items[id].key))).size}
                  roundSize={customIds.length}
                  conflict={conflict}
                  onChange={setPreferred}
                  onLibraryChanged={onLibraryChanged}
                  onBack={scoped ? closePanel : showMaterial}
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
                  <button className={s.row} type="button" onClick={() => { setHome(undefined); setPanel(null); }}>
                    <LibraryBig size={18} aria-hidden /> <span>{copy.allWords}</span>{!home && <Check size={16} aria-hidden />}
                  </button>
                  <LearningSource userId={userId} label={copy.learning} selected={!!home?.learning}
                    error={t.libraryUnavailable + " " + copy.retry}
                    onSelect={scope => {
                      setHome({name: copy.learning, ...scope});
                      setPanel(null);
                    }} />
                  <button className={s.row} type="button" onClick={() => openMaterial("collections")}>
                    <Folder size={18} aria-hidden /> <span>{t.collectionEntry}</span>
                  </button>
                  {onOpenLibrary && <button className={s.row} type="button" onClick={onOpenLibrary}>
                    <LibraryBig size={18} aria-hidden /> <span>{picker.open}</span>
                  </button>}
                  <button className={s.row} type="button" onClick={() => openMaterial("words")}>
                    <List size={18} aria-hidden /> <span>{t.wordEntry}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </PracticePanel>
      )}
    </div>
  );
}
