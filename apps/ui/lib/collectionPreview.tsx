"use client";
import { createContext, useContext, type ReactNode } from "react";
import type { Preview } from "./preview";

export type CollectionPreview = Pick<Preview, "listId" | "title" | "level" | "count" | "slug" | "version" | "language"> & {subtitle?: string};
const Context = createContext<readonly CollectionPreview[]>([]);

export function CollectionPreviewProvider({value, children}: {value: CollectionPreview | readonly CollectionPreview[]; children: ReactNode}) {
  return <Context.Provider value={Array.isArray(value) ? value : [value]}>{children}</Context.Provider>;
}

export function useCollectionPreviews() {
  return useContext(Context);
}
