import { useState } from "react";
import { CatalogFilter } from "@/components/library/catalog/CatalogFilters";
import { catalogCopy } from "@/components/library/catalog/copy";
import type { InterfaceLanguage } from "@/lib/i18n/registry";
import type { TrainingSetupOption } from "@/lib/training/setups/availability";
import s from "./trainingSourcePicker.module.css";

function choices(values: string[], label: (key: string) => string, locale: string) {
  return Array.from(new Set(values), key => ({key, label: label(key)}))
    .sort((a, b) => a.label.localeCompare(b.label, locale));
}

export function useExerciseFilters(
  lists: TrainingSetupOption[], locale: InterfaceLanguage, scope: string,
  enabled: boolean, activate: () => void,
) {
  const [picked, setPicked] = useState({scope, goal: "", skill: ""});
  const copy = catalogCopy(locale);
  const exercises = lists.flatMap(row => row.exercise ? [row.exercise] : []);
  const goals = choices(exercises.map(x => x.goal), copy.topicLabel, locale);
  const goal = enabled && picked.scope === scope && goals.some(x => x.key === picked.goal) ? picked.goal : "";
  const skills = choices(exercises.filter(x => !goal || x.goal === goal).map(x => x.skill), copy.skillLabel, locale);
  const skill = enabled && picked.scope === scope && skills.some(x => x.key === picked.skill) ? picked.skill : "";
  const change = (goal: string, skill: string) => {
    setPicked({scope, goal, skill});
    activate();
  };

  return {
    key: [goal, skill].join("|"),
    reset: () => setPicked({scope, goal: "", skill: ""}),
    matches: ({exercise}: TrainingSetupOption) =>
      (!goal || exercise?.goal === goal) && (!skill || exercise?.skill === skill),
    subtitle: ({exercise}: TrainingSetupOption) => exercise
      ? [copy.topicLabel(exercise.goal), copy.skillLabel(exercise.skill)].join(" · ") : "",
    controls: enabled && goals.length > 0 && (
      <div className={s.exerciseFilters}>
        <CatalogFilter locale={locale} dimension="goals" options={goals} value={goal}
          onChange={value => change(value, "")} />
        <CatalogFilter locale={locale} dimension="skills" options={skills} value={skill}
          onChange={value => change(goal, value)} />
      </div>
    ),
  };
}
