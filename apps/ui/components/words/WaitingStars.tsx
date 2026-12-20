import React from "react";
import s from "./wordMap.module.css";

export function WaitingStars() {
  return (
    <svg className={s.waitingStars} aria-hidden width="54" height="28" viewBox="0 0 54 28" fill="currentColor">
      <path d="M8 10Q9 17 15 18Q9 19 8 26Q7 19 1 18Q7 17 8 10" />
      <path d="M27 1Q28 10 37 11Q28 12 27 21Q26 12 17 11Q26 10 27 1" />
      <path d="M46 10Q47 17 53 18Q47 19 46 26Q45 19 39 18Q45 17 46 10" />
    </svg>
  );
}
