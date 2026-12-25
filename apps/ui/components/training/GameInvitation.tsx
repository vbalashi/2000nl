"use client";

import { useEffect, useState } from "react";
import { Gamepad2 } from "lucide-react";
import en from "@/app/games/storage.en.json";
import ru from "@/app/games/storage.ru.json";
import { formatMessage, getInterfaceCatalog } from "@/lib/i18n/catalog";
import { interfaceFormattingLocale } from "@/lib/i18n/registry";
import { parseDailyExerciseAllowance } from "@/lib/training/dailyExerciseAllowance";

export function GameInvitation({
  language,
  userId,
  slug,
  open,
}: {
  language: string;
  userId?: string;
  slug?: string;
  open: () => void;
}) {
  const [count, setCount] = useState<number | null>(null);
  const copy = slug ? getInterfaceCatalog(language).features.guestGames : language === "ru" ? ru : en;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      try {
        const response = slug
          ? await fetch("/api/guest/" + slug + "/games?summary=1", { cache: "no-store", signal })
          : await (
              await import("@/lib/preferences/accountRequest")
            ).authenticatedAccountRequest("/games/results", userId!, { signal });
        if (!response.ok) return;
        const { allowance } = await response.json();
        const budget = parseDailyExerciseAllowance(allowance ?? null);
        if (!signal.aborted) setCount(budget?.remaining ?? Infinity);
      } catch {
        /* The day summary remains usable without Games. */
      }
    }
    void read();
    return () => controller.abort();
  }, [userId, slug]);
  if (!count) return null;
  const displayCount = slug ? new Intl.NumberFormat(interfaceFormattingLocale(language)).format(count) : String(count);
  return (
    <button
      type="button"
      onClick={open}
      className="mb-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[var(--practice-border)] px-3 py-2 text-[var(--practice-accent)]"
    >
      <Gamepad2 size={20} aria-hidden />
      {Number.isFinite(count) ? formatMessage(copy.playRemaining, { count: displayCount }) : copy.play}
    </button>
  );
}
