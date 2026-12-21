import React from "react";
import { normalizeAnswer, type Item, type questionText } from "./model";

export function instruction(q: Item, tasks: Record<string, string>) {
  const task = Object.hasOwn(tasks, q.skill) ? tasks[q.skill] : q.task;
  const [start, end] = task.split("{word}");
  return end === undefined ? task : <>{start}<strong lang="nl">{q.word}</strong>{end}</>;
}

export function sourcePhrase(skill: string, { cue, before, after }: ReturnType<typeof questionText>) {
  if (!cue || (skill !== "synonym" && skill !== "antonym")) return cue;
  // The sentence contains the inflected form, which may differ from the lemma.
  if (!cue.startsWith(before) || !cue.endsWith(after)) return cue;
  return <>{before}<strong>{cue.slice(before.length, cue.length - after.length)}</strong>{after}</>;
}

export function solution(q: Item, value: string, before: string, after: string) {
  const match =
    q.answers.find((candidate) => normalizeAnswer(candidate) === normalizeAnswer(value)) ?? q.answers[0];
  return !before && after ? match[0].toUpperCase() + match.slice(1) : match;
}
