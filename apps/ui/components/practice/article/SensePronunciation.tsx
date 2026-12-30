import React from "react";
import type { PlatformWordDetailsV2 } from "../../../../../packages/shared/types/platformV2";
import s from "./sensePronunciation.module.css";

// Only format unambiguous accent/transcription pairs. Other dictionaries can
// supply a prose pronunciation note, or a transcription with its own notation.
const dualAccent = /^([A-Z]{2,3})\s+(\/[^/\n]+\/)\s*·\s*([A-Z]{2,3})\s+(\/[^/\n]+\/)$/u;

export function SensePronunciation({ details, language }: {
  details?: PlatformWordDetailsV2;
  language?: string;
}) {
  return <>{details?.pronunciationNotes?.map(({ detailId, text }) => {
    const value = text.trim();
    if (!value) return null;
    const pair = dualAccent.exec(value);
    if (!pair) return <p key={detailId} className={s.note} data-sense-pronunciation lang={language} dir="auto">{value}</p>;
    const [, first, firstIPA, second, secondIPA] = pair;
    const shared = firstIPA === secondIPA;
    return (
      <p key={detailId} data-sense-pronunciation className={s.accents} dir="ltr" lang={language}>
        <span><span className={s.region}>{shared ? first + " · " + second : first}</span> {firstIPA}</span>
        {!shared && <span><span className={s.region}>{second}</span> {secondIPA}</span>}
      </p>
    );
  })}</>;
}
