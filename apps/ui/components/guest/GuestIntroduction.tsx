"use client";

import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";

const key = "2000nl:guest-introduction:v1";
let seenInTab = false;

export function rememberIntroduction() {
  seenInTab = true;
  try { localStorage.setItem(key, "1"); } catch { /* Storage is optional. */ }
}

function firstVisit() {
  if (seenInTab) return false;
  try { return localStorage.getItem(key) !== "1"; } catch { return true; }
}

export function GuestIntroduction({ language }: { language: string }) {
  const [visible, setVisible] = useState(firstVisit);
  useEffect(() => { if (visible) rememberIntroduction(); }, [visible]);
  if (!visible) return null;
  const { tour } = getInterfaceCatalog(language);
  return (
    <aside className="flex items-start gap-2 rounded-2xl bg-[var(--practice-surface-subtle)] p-4"
      aria-label={tour.startTitle}>
      <div className="flex-1">
        <h3 className="font-semibold">{tour.startTitle}</h3>
        <p className="mt-1 text-sm text-[var(--practice-text-secondary)]">{tour.revealBody}</p>
      </div>
      <button type="button" className="-m-2 grid size-11 place-items-center rounded-full"
        aria-label={tour.close} onClick={() => setVisible(false)}><X size={18}/></button>
    </aside>
  );
}
