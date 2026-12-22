"use client";

import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import React, { useEffect, useState } from "react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import { getUiMessages } from "@/lib/uiMessages";
import styles from "./supportFeedback.module.css";

type HistoryPage = { items: { id: string; created_at: string }[]; hasNext: boolean };

export function SupportFeedbackHistory({ language, userId }: { language: OnboardingLanguage; userId: string }) {
  const copy = getUiMessages(language).supportFeedback;
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ page: number; attempt: number; data: HistoryPage | null }>();
  const current = result?.page === page && result.attempt === attempt ? result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const headers = await authenticatedJsonHeaders(userId);
        const response = await fetch(`/api/feedback/support?page=${page}`, { headers, signal: controller.signal });
        if (!response.ok) throw new Error("Could not load support history");
        const data: HistoryPage = await response.json();
        if (!controller.signal.aborted) setResult({ page, attempt, data });
      } catch {
        if (!controller.signal.aborted) setResult({ page, attempt, data: null });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, page, userId]);

  if (!current) return <ReadPlaceholder label={copy.historyLoading} multiline/>;
  if (!current.data) return <>
    <p role="alert">{copy.historyFailed}</p>
    <ActionButton onClick={() => setAttempt(value => value + 1)}>{copy.historyRetry}</ActionButton>
  </>;

  const { items, hasNext } = current.data;
  const dates = new Intl.DateTimeFormat(language, { dateStyle: "medium" });
  return <>
    {items.length ? (
      <ul className={styles.historyList}>
        {items.map(item => (
          <li key={item.id}>
            <code>{item.id}</code>
            <time dateTime={item.created_at}>{dates.format(new Date(item.created_at))}</time>
          </li>
        ))}
      </ul>
    ) : <p className={styles.historyEmpty}>{copy.historyEmpty}</p>}
    {(page > 1 || hasNext) && <div className={styles.historyActions}>
      <ActionButton disabled={page === 1} onClick={() => setPage(value => value - 1)}>{copy.historyPrevious}</ActionButton>
      <ActionButton disabled={!hasNext} onClick={() => setPage(value => value + 1)}>{copy.historyNext}</ActionButton>
    </div>}
  </>;
}
