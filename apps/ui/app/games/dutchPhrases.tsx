import React from "react";
import s from "./session.module.css";

// Keep apostrophes and hyphens inside words, but allow quotes around a phrase.
const wordBefore = /[\p{L}\p{M}\p{N}_]['’ʼ‐‑-]?$/u;
const wordAfter = /^['’ʼ‐‑-]?[\p{L}\p{M}\p{N}_]/u;

/** Only catalogue-authored, case-sensitive phrases are Dutch. Unmarked text stays literal. */
export function dutchPhrases(text: string, phrases?: readonly string[]): React.ReactNode {
  if (!Array.isArray(phrases) || !phrases.length) return text;
  const terms = [...new Set(phrases.filter(value => typeof value === "string" && value.trim()))]
    .sort((a, b) => b.length - a.length);
  const hits: { start: number; end: number }[] = [];
  for (const term of terms) {
    for (let start = text.indexOf(term); start !== -1; start = text.indexOf(term, start + 1)) {
      const end = start + term.length;
      if (wordBefore.test(text.slice(0, start)) || wordAfter.test(text.slice(end))) continue;
      if (hits.some(hit => start < hit.end && hit.start < end)) continue;
      hits.push({ start, end });
    }
  }
  if (!hits.length) return text;
  const result: React.ReactNode[] = [];
  let cursor = 0;
  for (const { start, end } of hits.sort((a, b) => a.start - b.start)) {
    result.push(text.slice(cursor, start), <strong className={s.dutch} lang="nl" key={start}>{text.slice(start, end)}</strong>);
    cursor = end;
  }
  return [...result, text.slice(cursor)];
}
