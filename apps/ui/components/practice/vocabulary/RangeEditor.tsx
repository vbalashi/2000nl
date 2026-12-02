"use client";
import React, { useId, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { localizedSection } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { validFrequencyRange } from "@/lib/vocabulary/selection";
import { DialogSurface } from "../ui/DialogSurface";
import { IconAction } from "../ui/IconAction";
import { RangeStepControl } from "./RangeStepControl";
import controls from "../builder/builderControls.module.css";
import workspace from "../library/libraryWorkspace.module.css";
import s from "./vocabularySelection.module.css";

type Boundary = "from" | "to";
const copy = localizedSection("rangeEditor");

export function RangeEditor({ initialFrom, initialTo, language, title, onCancel, onApply }: {
  initialFrom: number;
  initialTo: number;
  language: OnboardingLanguage;
  title: string;
  onCancel: () => void;
  onApply: (from: number, to: number) => void;
}) {
  const id = useId();
  const t = copy[language];
  const [step, setStep] = useState(1);
  const [draft, setDraft] = useState({ from: String(initialFrom), to: String(initialTo) });
  const from = Number(draft.from);
  const to = Number(draft.to);
  const valid = validFrequencyRange(from, to);

  function change(boundary: Boundary, delta: number) {
    setDraft(current => {
      const start = Number(current.from);
      const end = Number(current.to);
      const safeStart = Number.isSafeInteger(start) && start >= 1 ? start : initialFrom;
      const safeEnd = Number.isSafeInteger(end) && end >= safeStart ? end : Math.max(initialTo, safeStart);
      const value = boundary === "from"
        ? Math.max(1, Math.min(safeEnd, safeStart + delta))
        : Math.max(safeStart, Math.min(Number.MAX_SAFE_INTEGER, safeEnd + delta));
      return { from: String(safeStart), to: String(safeEnd), [boundary]: String(value) };
    });
  }

  return (
    <DialogSurface onDismiss={onCancel} aria-labelledby={`${id}-title`} className={s.rangeDialog}>
      <form onSubmit={event => {
        event.preventDefault();
        if (valid) onApply(from, to);
      }}>
        <h2 id={`${id}-title`}>{title}</h2>
        <RangeStepControl value={step} onChange={setStep} label={t.step}/>
        <div className={s.boundaries}>
          {(["from", "to"] as const).map(boundary => {
            const isStart = boundary === "from";
            const min = isStart || !valid ? 1 : from;
            const max = isStart && valid ? to : Number.MAX_SAFE_INTEGER;
            const value = isStart ? from : to;
            const fieldId = `${id}-${boundary}`;
            const label = t[boundary];
            return (
              <div key={boundary} className={controls.rangeGroup} role="group" aria-label={label}>
                <label htmlFor={fieldId} className={controls.label}>{label}</label>
                <div className={s.stepper}>
                  <IconAction className={`${workspace.button} ${s.stepAction}`} label={isStart ? t.minusFrom : t.minusTo}
                    disabled={valid && value <= min} onClick={() => change(boundary, -step)}>
                    <Minus size={16}/>
                  </IconAction>
                  <input id={fieldId} aria-label={label} className={`${workspace.field} ${s.stepValue}`}
                    type="number" inputMode="numeric" min={min} max={max} step={1} required value={draft[boundary]}
                    onChange={event => {
                      const next = event.target.value;
                      setDraft(current => ({ ...current, [boundary]: next }));
                    }}/>
                  <IconAction className={`${workspace.button} ${s.stepAction}`} label={isStart ? t.plusFrom : t.plusTo}
                    disabled={valid && value >= max} onClick={() => change(boundary, step)}>
                    <Plus size={16}/>
                  </IconAction>
                </div>
              </div>
            );
          })}
        </div>
        {!valid && <p className={workspace.error} role="alert">{t.invalid}</p>}
        <div className={s.rangeActions}>
          <button className={workspace.button} type="button" onClick={onCancel}>{t.cancel}</button>
          <button className={workspace.button} type="submit" disabled={!valid}>{t.apply}</button>
        </div>
      </form>
    </DialogSurface>
  );
}
