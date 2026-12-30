import { describe, expect, it } from "vitest";
import {
  catalogEntries, catalogGroups, filterCatalog, hasEditorialCollections,
} from "@/components/library/catalog/model";
import type { WordListSummary } from "@/lib/types";

function demo(description: string, extra: Partial<WordListSummary> = {}): WordListSummary {
  return { id: description, name: "Demo 11", language_code: "nl", type: "curated", description, ...extra };
}

describe("editorial collection metadata", () => {
  it("uses the same visibility boundary for the navigation and the catalog", () => {
    const excluded = [
      demo("A2 · Delta", { type: "user" }),
      demo("A2 · Delta", { is_starter: true }),
      demo("KNM · 1", { language_code: "es", primary_language_code: "nl" }),
      demo("KNM · 2", { language_code: null }),
      demo("A1 · Delta", { description: null }),
      ...["A1", "C3 · Delta", "A1 ·   ", "A1 · A · B", "B1 · A\nB", "KNM · 0",
        "KNM · 9", "KNM · 10", "KNM · 2a", "pre A1 · Alpha"].map(value => demo(value)),
    ];
    expect(hasEditorialCollections(excluded, "nl")).toBe(false);
    expect(catalogEntries(excluded, "nl")).toEqual([]);
    const accepted = demo(" B2 · Delta & Gamma ");
    expect(hasEditorialCollections([...excluded, accepted], "nl")).toBe(true);
    expect(catalogEntries([...excluded, accepted], "nl")).toEqual([
      { badge: "B2", collection: accepted, topic: "Delta & Gamma" },
    ]);
  });

  it("sorts CEFR levels and numbered sections independently without changing the source", () => {
    const sections = Array.from({ length: 8 }, (_, i) => demo(`KNM · ${8 - i}`));
    const levels = ["B2", "A2", "A1", "C1", "C2", "B1"].map(level => demo(`${level} · Delta`));
    const input = Object.freeze([...sections, ...levels]);
    const entries = catalogEntries(input, "nl");
    const label = (topic: string) => topic;
    const groups = catalogGroups(filterCatalog(entries, "levels", "", label), "levels", "en", label);
    expect(groups.map(group => group.label)).toEqual(["A1", "A2", "B1", "B2", "C1", "C2"]);
    expect(filterCatalog(entries, "knm", "", label).map(row => row.collection)).toEqual([...sections].reverse());
    expect(filterCatalog(entries, "knm", "knm 6", label)[0].collection).toBe(sections[2]);
  });

  it("searches original titles, levels, source topics and localized topics in either CEFR view", () => {
    const first = demo("A2 · Delta", { name: "Démonstration 1" });
    const entries = catalogEntries([first, demo("C1 · Alpha"), demo("KNM · 1")], "nl");
    const label = (topic: string) => topic === "Delta" ? "Альфа" : "Бета";
    expect(catalogGroups(filterCatalog(entries, "topics", "", label), "topics", "ru", label)
      .map(group => group.key)).toEqual(["Delta", "Alpha"]);
    for (const search of ["DeMoNs", "DELTA", "A2 · Delta", "  аЛьФа   a2  "]) {
      for (const mode of ["topics", "levels"] as const) {
        expect(filterCatalog(entries, mode, search, label).map(row => row.collection)).toEqual([first]);
      }
    }
  });
});
