"use client";

import React, { useEffect, useState } from "react";
import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import { getUiMessages } from "@/lib/uiMessages";
import type { GuestCollection, GuestWord } from "./guestLibrary";
import { CollectionWords } from "./CollectionWords";
import type { Topic } from "./CollectionTraining";

type Library = { collections: GuestCollection[]; words: GuestWord[] };

export function CollectionLibrary({ topic, startedOnly, close, login, onClosed }: {
  topic: Topic;
  startedOnly: boolean;
  close: () => void;
  login: () => void;
  onClosed: () => void;
}) {
  const ui = getUiMessages(useInterfaceLanguage());
  const [library, setLibrary] = useState<Library>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  // The parent replaces topic on visibility changes and policy refreshes.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      try {
        const result = await fetch("/api/guest/" + topic.slug + "/library", { signal, cache: "no-store" });
        if (signal.aborted) return;
        if (result.status === 401 || result.status === 403) return onClosed();
        if (!result.ok) throw new Error();
        const publication: Library = await result.json();
        if (!publication.collections.some(item => item.slug === topic.slug)) throw new Error();
        if (!signal.aborted) {
          setLibrary(publication);
          setFailed(false);
        }
      } catch {
        if (!signal.aborted) {
          setLibrary(undefined);
          setFailed(true);
        }
      }
    }
    void read();
    return () => controller.abort();
  }, [topic, retry, onClosed]);

  const collection = library?.collections.find(item => item.slug === topic.slug);
  if (collection && library) return <CollectionWords collection={collection} words={library.words}
    startedOnly={startedOnly} close={close} login={login}/>;
  return <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center gap-3 px-4 text-center">
    {failed ? <>
      <p role="alert">{ui.trainingOverview.sourceUnavailable}</p>
      <button className="min-h-11 underline" onClick={() => {setFailed(false); setRetry(n => n + 1);}}>
        {ui.trainingOverview.retry}
      </button>
    </> : <p role="status">{ui.trainingOverview.loading}</p>}
    <button className="min-h-11" onClick={close}>{ui.trainingSession.back}</button>
  </div>;
}
