"use client";

import React, { useEffect, useState } from "react";
import { linkedCollectionId } from "@/lib/collections/linkedCollection";
import { fetchListSummaryById } from "@/lib/training/listService";
import { getUiMessages } from "@/lib/uiMessages";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import type { WordListSummary } from "@/lib/types";
import { organizationCopy } from "@/components/library/organization/copy";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import { DelayedReadNotice } from "@/components/system/DelayedReadNotice";

type Props = {
  userId: string;
  open: boolean;
  locale: OnboardingLanguage;
  children: (initial?: WordListSummary) => React.ReactNode;
};

// Mounted only within the authenticated, account-keyed shell. The active
// language catalogue may not yet be hydrated or include the linked language.
export function LinkedCollectionEntry({userId, open, locale, children}: Props) {
  const [id, setId] = useState(() => open && typeof window !== "undefined"
    ? linkedCollectionId(new URL(window.location.href)) : undefined);
  const [result, setResult] = useState<WordListSummary | null>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!id) return;
    // Consume this one-shot intent before the Library adds its Back layers.
    const url = new URL(window.location.href);
    if (linkedCollectionId(url) === id) {
      url.searchParams.delete("collectionId");
      window.history.replaceState(window.history.state, "", url);
    }
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      setResult(null);
    }, 10000);
    void fetchListSummaryById({userId, listId:id, listType:"user", signal:controller.signal})
      .then(row => {
        if (!controller.signal.aborted) {
          setResult(row?.id === id && row.type === "user" && row.ownership !== "received" ? row : null);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setResult(null); })
      .finally(() => window.clearTimeout(timeout));
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [id, userId, attempt]);

  if (!id || result) return children(result ?? undefined);
  if (!open) return null;
  const copy = organizationCopy(locale);
  const library = getUiMessages(locale).library;
  return <section className="flex flex-col items-center gap-4 p-6">
    {result === undefined
      ? <DelayedReadNotice><ReadPlaceholder label={copy.loading}/></DelayedReadNotice>
      : <>
        <p role="alert">{library.materialUnavailable}</p>
        <div className="flex gap-4">
          <button type="button" className="min-h-11 underline" onClick={() => {
            setResult(undefined);
            setAttempt(n => n + 1);
          }}>{copy.retry}</button>
          <button type="button" className="min-h-11 underline" onClick={() => setId(undefined)}>{library.title}</button>
        </div>
      </>}
  </section>;
}
