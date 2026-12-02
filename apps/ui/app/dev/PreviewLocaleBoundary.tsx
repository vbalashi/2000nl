"use client";

import { useEffect, useState, type ReactNode } from "react";
import { initializeInterfaceSnapshot, ensureInterfaceLanguage } from "@/lib/i18n/clientSnapshot";
import { getInterfaceSnapshot } from "@/lib/i18n/runtime";

/** Fixtures may pin a different interface locale from the browser or account preference. */
export function usePreviewLocale(requested: string | null): string | null {
  const [loaded, setLoaded] = useState<string | null>(null);
  useEffect(() => {
    if (!requested) return;
    let active = true;
    async function prepare(language: string) {
      await initializeInterfaceSnapshot();
      await ensureInterfaceLanguage(language);
      if (active) setLoaded(language);
    }
    void prepare(requested);
    return () => { active = false; };
  }, [requested]);

  if (loaded && !Object.hasOwn(getInterfaceSnapshot().catalogs, loaded)) {
    throw new Error(`The preview could not load interface language ${loaded}.`);
  }
  return loaded;
}

export function PreviewLocaleBoundary({ language, secondLanguage, children }: {
  language: string;
  secondLanguage?: string;
  children: ReactNode;
}) {
  const first = usePreviewLocale(language);
  const second = usePreviewLocale(secondLanguage ?? null);
  return first === language && (!secondLanguage || second === secondLanguage) ? children : null;
}
