"use client";

import Link from "next/link";
import React, { createContext, useContext, type ReactNode } from "react";
import { getUiMessages } from "@/lib/uiMessages";

const CatalogUrl = createContext<string | undefined>(undefined);

export function PublicCatalog({ url, children }: { url?: string; children: ReactNode }) {
  return <CatalogUrl.Provider value={url}>{children}</CatalogUrl.Provider>;
}

export function CollectionAlternatives({ language, signedIn }: { language: string; signedIn: boolean }) {
  const url = useContext(CatalogUrl);
  const ui = getUiMessages(language);
  if (url) return <a className="underline" href={url} referrerPolicy="no-referrer">{ui.collections.title}</a>;
  return signedIn ? <Link prefetch={false} className="underline" href="/?destination=library">{ui.navigation.library}</Link> : null;
}
