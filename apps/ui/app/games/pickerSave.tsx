"use client";

import React, { useEffect, useMemo, useState } from "react";
import { FolderPlus } from "lucide-react";
import { EMPTY_LIBRARY_ENTRY_FILTERS } from "@/lib/platform/librarySearchScope";
import type { WordListSummary } from "@/lib/types";
import type { Language } from "./model";
import en from "./picker.en.json";
import ru from "./picker.ru.json";
import s from "./picker.module.css";

type Props = {
  userId: string;
  language: Language;
  ids: readonly string[];
  onLibraryChanged?: () => void;
};

// The game never creates a collection, plans an addition or submits a write.
// Open Library's existing preview and confirmation for the selected articles.
export function SaveArticles({ userId, language, ids, onLibraryChanged }: Props) {
  const t = language === "ru" ? ru : en;
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<number>();
  const [dialog, setDialog] = useState<{
    Component: typeof import("@/components/training/wordlist/WordsBulkDialog").WordsBulkDialog;
    lists: WordListSummary[];
  } | null>();
  const selection = useMemo(() => ({
    groups: [...ids].sort(), all: false, language: "nl", category: "browse" as const,
    query: "", dictionaryIds: null, filters: EMPTY_LIBRARY_ENTRY_FILTERS,
  }), [ids]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function prepare() {
      const [{ WordsBulkDialog }, { fetchUserLists }] = await Promise.all([
        import("@/components/training/wordlist/WordsBulkDialog"),
        import("@/lib/training/listService"),
      ]);
      if (signal.aborted) return;
      const lists = await fetchUserLists(userId, "nl", signal);
      if (!signal.aborted) setDialog({ Component: WordsBulkDialog, lists });
    }
    void prepare().catch(() => {
      if (!signal.aborted) { setDialog(null); setOpen(false); }
    });
    return () => controller.abort();
  }, [open, userId]);

  if (!ids.length) return null;
  if (ids.length > 200) return <p className={s.note}>{t.saveLimit}</p>;
  return <div className={s.save}>
    <button className={s.link} type="button" onClick={() => {
      setSaved(undefined);
      setDialog(undefined);
      setOpen(!open);
    }}>
      <FolderPlus size={16} aria-hidden="true"/>{open && !dialog ? t.cancel : t.save}
    </button>
    {dialog === null && <span role="alert" className={s.note}>{t.saveError}</span>}
    {saved !== undefined && <span role="status" className={s.note}>{t.saved} · {saved}</span>}
    {open && dialog && <dialog.Component userId={userId} language={language} lists={dialog.lists}
      selection={selection} onClose={() => setOpen(false)} onListsUpdated={onLibraryChanged}
      onDone={count => { setOpen(false); setSaved(count); onLibraryChanged?.(); }}/>}
  </div>;
}
