"use client";

import React, {useCallback, useEffect, useState} from "react";
import {WaitingStars} from "@/components/words/WaitingStars";
import s from "./games.module.css";
import type {WordGamesSource} from "@/components/navigation/WordGamesContext";
import {DialogSurface} from "@/components/practice/ui/DialogSurface";
import dialog from "@/components/training/library-v2/AuthorEntryArchiveDialog.module.css";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import {authenticatedJsonHeaders} from "@/lib/platform/platformV2Http";
import type {Catalog, Language} from "./model";
import type {GameLibrary} from "./picker";
import {loadGameLibrary, type GameLibraryRequest} from "./library";
import {preventRepeatedGameAction} from "./session";
import {GamesPreview} from "./preview";
import {useGameProgress} from "./useGameProgress";
import en from "./en.json";
import ru from "./ru.json";
import storageRu from "./storage.ru.json";
import storageEn from "./storage.en.json";

type Props = {
  userId: string;
  language: Language;
  source?: WordGamesSource;
  returnTo?: "library" | "progress";
  onClose: () => void;
  onPlayingChange: (playing: boolean) => void;
  onPendingChange?: (pending: boolean) => void;
  onOpenLibrary: () => void;
};

export default function GameHost(props: Props) {
  const [generation, setGeneration] = useState(0);
  return <AccountGames key={props.userId + ":" + generation} {...props} reload={() => setGeneration(n => n + 1)} />;
}

function AccountGames({source, onPendingChange, reload, ...props}: Props & {reload: () => void}) {
  const {userId, language, onClose, onPlayingChange} = props;
  const [pending, setPending] = useState(false);
  const retryButton = React.useRef<HTMLButtonElement>(null);
  const [leaving, setLeaving] = useState(false);
  const {progress, failedRead, failedWrite, answer, retryWrite, discardUnconfirmed} = useGameProgress(userId, writing => {
    setPending(writing);
    onPendingChange?.(writing);
  });
  // Navigation stays locked until a just-submitted answer is acknowledged or
  // explicitly discarded. Preserve the request to return to the Library.
  useEffect(() => {
    if (leaving && !pending) onClose();
  }, [leaving, pending, onClose]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failed, setFailed] = useState(false);
  // Start a Library scope alongside the game catalogue and progress reads.
  const [requested, setRequested] = useState<GameLibraryRequest | undefined>(
    source?.kind === "scope" ? {kind: "scope"} : undefined,
  );
  const [allEntries, setAllEntries] = useState<string[] | null>();
  const [library, setLibrary] = useState<GameLibrary | null>();
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const requestLibrary = useCallback((request: GameLibraryRequest) => {
    setLoadingLibrary(true);
    setLibrary(previous => request.kind === "collections" && previous?.collections.length
      ? {collections: previous.collections, words: []} : undefined);
    setRequested(request);
  }, []);
  const text = language === "ru" ? ru : en;
  const messages = language === "ru" ? storageRu : storageEn;

  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    async function read() {
      const headers = await authenticatedJsonHeaders(userId);
      const response = await fetch("/games/content?lang=" + language, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]), headers, cache: "no-store",
      });
      if (!response.ok) throw new Error("Game catalog");
      const data: Catalog = await response.json();
      if (!signal.aborted) setCatalog(data);
    }
    void read().catch(() => {
      if (!signal.aborted) return read();
    }).catch(() => { if (!signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [userId, language]);

  useEffect(() => {
    if (!requested) return;
    const controller = new AbortController();
    const {signal} = controller;
    loadGameLibrary(userId, signal, requested, source)
      .then(result => { if (!signal.aborted) setLibrary(result); })
      .catch(() => { if (!signal.aborted) setLibrary(null); })
      .finally(() => { if (!signal.aborted) setLoadingLibrary(false); });
    return () => controller.abort();
  }, [requested, source, userId]);

  useEffect(() => {
    if (source) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      const headers = await authenticatedJsonHeaders(userId);
      const response = await fetch("/games/words?scope=all", {
        headers, cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      });
      if (!response.ok) throw new Error("Library unavailable");
      const ids = await response.json();
      if (!Array.isArray(ids) || !ids.every(id => typeof id === "string")) throw new Error("Invalid scope");
      if (!signal.aborted) setAllEntries(ids);
    }
    void read().catch(() => { if (!signal.aborted) setAllEntries(null); });
    return () => controller.abort();
  }, [source, userId]);

  useEffect(() => {
    if (!progress) onPlayingChange(false);
  }, [progress, onPlayingChange]);

  // Keep the catalogue and its available exercises in a single reveal.
  // Never paint a partial menu while the Library intersection is in flight.
  if (!failed && !failedRead && (!catalog || !progress || (!source && allEntries === undefined))) {
    return <div role="status" aria-label={messages.loading} className={theme.theme + " " + s.waiting} data-colour-mode="app">
      <WaitingStars />
    </div>;
  }
  if (!catalog || !progress) return (
    <div role="status" className={theme.theme + " mx-auto p-6"} data-colour-mode="app">
      <p>{messages.unavailable}</p>
      <div className={dialog.actions}>
        <button className={dialog.button} onClick={onClose}>{props.returnTo ? text.returns[props.returnTo] : messages.back}</button>
        <button className={dialog.button + " " + dialog.primary} onClick={reload}>{messages.again}</button>
      </div>
    </div>
  );
  return <>
    {leaving ? <div role="status" className={theme.theme + " mx-auto p-6"}>{props.returnTo && text.returns[props.returnTo]}</div> :
    <GamesPreview {...props} onClose={pending && source ? () => setLeaving(true) : onClose} text={text} content={catalog} progress={progress} onAnswer={answer}
      library={library ?? undefined} loadingLibrary={loadingLibrary || library === undefined}
      onRequestLibrary={requestLibrary}
      onLibraryChanged={() => { if (requested) requestLibrary({...requested}); }}
      allEntries={allEntries} onReload={reload}
      initialSource={source?.kind === "topic" ? {topic: source} : source?.kind === "scope" ? {scope: true} :
        source?.kind === "collection" ? {collectionId: source.id} : undefined}
    />}
    {/* A close request must neither resubmit nor discard an unconfirmed answer. */}
    {failedWrite && <DialogSurface className={dialog.dialog} lang={language}
      initialFocusRef={retryButton} onKeyDownCapture={preventRepeatedGameAction}
      aria-labelledby="game-write-error" aria-describedby="game-write-description" onDismiss={() => retryButton.current?.focus()}>
      <h2 className={dialog.title} id="game-write-error">{messages.saveFailed}</h2>
      <p className={dialog.body} id="game-write-description">{messages.offline}</p>
      <div className={dialog.actions}>
        <button tabIndex={0} className={dialog.button} onClick={() => { props.onPlayingChange(false); discardUnconfirmed(); }}>{messages.discard}</button>
        <button tabIndex={0} ref={retryButton} className={dialog.button + " " + dialog.primary} onClick={() => void retryWrite()}>{messages.again}</button>
      </div>
    </DialogSurface>}
  </>;
}
