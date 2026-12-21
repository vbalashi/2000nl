"use client";
import React, { useState } from "react";
import { EditorialCatalog } from "@/components/library/catalog/EditorialCatalog";
import { SavedTrainingTools } from "@/components/practice/SavedTrainingTools";
import { SearchField } from "@/components/practice/ui/SearchField";
import type { WordListSummary } from "@/lib/types";
import theme from "@/components/practice/ui/practiceTheme.module.css";

const lists: WordListSummary[] = [
  { id: "fixture-a", name: "Everyday life", type: "curated", language_code: "nl", description: "A1 · Life", item_count: 21 },
  { id: "fixture-b", name: "People", type: "curated", language_code: "nl", description: "B1 · Society", item_count: 12 },
];
/** Real components with synthetic data; no user session or database required. */
export function SearchComparisonPreview() {
  const [mode, setMode] = useState("light");
  const [filter, setFilter] = useState({ query: "", language: "" });
  return <main className={theme.theme} data-colour-mode={mode} style={{padding: 20, minHeight: "100vh", background: "var(--practice-canvas)", color: "var(--practice-text)"}}>
    <h1>Search component comparison · demo data</h1>
    <button onClick={() => setMode("light")}>Light</button> <button onClick={() => setMode("dark")}>Dark</button>
    <section data-testid="reference"><h2>Library · reference</h2><SearchField><input aria-label="Reference search" placeholder="Search topics and collections" /></SearchField></section>
    <section data-testid="picks"><h2>Library Picks</h2><EditorialCatalog lists={lists} locale="en" language="nl" onOpen={() => {}} /></section>
    <section data-testid="training"><h2>Training</h2><SavedTrainingTools language="en" filter={filter} onChange={setFilter} languages={[]} canFilter create="Create" onCreate={() => {}} /></section>
  </main>;
}
