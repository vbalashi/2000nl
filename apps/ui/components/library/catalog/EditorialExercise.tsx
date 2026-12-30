"use client";

import { useId, useState } from "react";
import { BookOpen, ChevronDown, Headphones, MessagesSquare, PenLine } from "lucide-react";
import type { Exercise } from "@/lib/collections/editorialExercise";
import type { InterfaceLanguage } from "@/lib/i18n/registry";
import { catalogCopy } from "./copy";
import s from "./editorialExercise.module.css";

type Props = {
  exercise: Exercise;
  language: string;
  locale: InterfaceLanguage;
};

export function skillIcon(skill: string) {
  switch (skill) {
    case "Writing": return PenLine;
    case "Speaking": return MessagesSquare;
    case "Listening": return Headphones;
    default: return BookOpen;
  }
}

export function EditorialExercise(props: Props) {
  // A reused training pane must never reveal the next check automatically.
  return <ExerciseBody key={JSON.stringify(props.exercise)} {...props}/>;
}

function ExerciseBody({ exercise, language, locale }: Props) {
  const title = useId();
  const answer = useId();
  const [open, setOpen] = useState(false);
  const copy = catalogCopy(locale);
  const Icon = skillIcon(exercise.skill);
  return (
    <section className={s.exercise} lang={locale} aria-labelledby={title}>
      <div className={s.heading}>
        <Icon size={16} aria-hidden />
        <h3 id={title}>{copy.task}</h3>
        <span>
          <bdi>{exercise.level}</bdi> · <bdi lang={language}>{exercise.goal}</bdi> · {copy.skillLabel(exercise.skill)}
        </span>
      </div>
      <p className={s.task} dir="auto" lang={language}>{exercise.task}</p>
      <button type="button" className={s.toggle} aria-expanded={open} aria-controls={answer}
        onClick={() => setOpen(previous => !previous)}>
        {copy.selfCheck}<ChevronDown size={16} aria-hidden />
      </button>
      <p id={answer} className={s.answer} hidden={!open} dir="auto" lang={language}>{exercise.check}</p>
    </section>
  );
}
