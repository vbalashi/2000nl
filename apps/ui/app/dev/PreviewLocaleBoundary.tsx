"use client";

import React, { useEffect, useState, type ReactNode } from "react";
import { initializeInterfaceSnapshot, ensureInterfaceLanguage } from "@/lib/i18n/clientSnapshot";
import { getInterfaceSnapshot } from "@/lib/i18n/runtime";

/** Fixtures may pin a different interface locale from the browser or account preference. */
export function usePreviewLocale(requested: string | null): string | null {
  const [loaded, setLoaded] = useState<string | null>(null);
  useEffect(() => {
    if (!requested) return;
    let active = true;
    let attempt = Promise.resolve();
    const prepare = () => {
      // An online event can arrive before an earlier offline request has finished.
      attempt = attempt.then(async () => {
        if (!active) return;
        await initializeInterfaceSnapshot();
        await ensureInterfaceLanguage(requested);
        if (active && Object.hasOwn(getInterfaceSnapshot().catalogs, requested)) {
          setLoaded(requested);
          active = false;
          window.removeEventListener("online", prepare);
        }
      }).catch(() => { /* Keep the current locale and retry when connectivity returns. */ });
    };
    window.addEventListener("online", prepare);
    prepare();
    return () => {
      active = false;
      window.removeEventListener("online", prepare);
    };
  }, [requested]);

  return loaded;
}

export function PreviewLocaleBoundary({ language, secondLanguage, children }: {
  language: string;
  secondLanguage?: string;
  children: ReactNode;
}) {
  const first = usePreviewLocale(language);
  const second = usePreviewLocale(secondLanguage ?? null);
  return first === language && (!secondLanguage || second === secondLanguage)
    ? children
    : <p role="status">Waiting for preview language data…</p>;
}
