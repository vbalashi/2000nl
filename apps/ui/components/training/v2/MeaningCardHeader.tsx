"use client";

import React from "react";
import { SenseCardScrollFade } from "../SenseCardChrome";
import type { TrainingHeaderParts } from "./TrainingCardTemplates";
import styles from "./meaningCardScroll.module.css";

const minimumReadingHeight = 120;

type Props = TrainingHeaderParts & {
  showTop: boolean;
};

export function MeaningCardHeader({toolbar, headword, translation, showTop}: Props) {
  const tools = React.useRef<HTMLElement>(null);
  const title = React.useRef<HTMLDivElement>(null);
  const hasWord = Boolean(headword);

  React.useLayoutEffect(() => {
    const row = tools.current;
    const viewport = row?.parentElement;
    const word = title.current;
    if (!viewport || !row || !word) return;

    // While the word is moving the cue belongs in the shrinking gap above it.
    let travel = 0;
    const updateCue = () => viewport.toggleAttribute("data-raising-word", viewport.scrollTop < travel);

    // Measure wrapped rows and large type on resize, never on a scroll frame.
    // Leave room to read and operate the article even in landscape or at zoom.
    const measure = () => {
      const rowHeight = row.getBoundingClientRect().height;
      const headingHeight = rowHeight + word.getBoundingClientRect().height;
      const budget = viewport.clientHeight - minimumReadingHeight;
      const pinWord = hasWord && headingHeight <= budget;
      const pinTools = rowHeight <= budget;
      travel = pinWord ? parseFloat(getComputedStyle(word).marginTop) : 0;
      updateCue();
      viewport.dataset.pinned = pinWord ? "word" : pinTools ? "toolbar" : "none";
      viewport.style.setProperty("--toolbar-height", rowHeight + "px");
      viewport.style.setProperty("--heading-height", headingHeight + "px");
      viewport.style.setProperty("--pinned-height", (pinWord ? headingHeight : pinTools ? rowHeight : 0) + "px");
    };
    measure();
    viewport.addEventListener("scroll", updateCue, {passive: true});
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    for (const element of [viewport, row, word]) observer?.observe(element);
    return () => {
      viewport.removeEventListener("scroll", updateCue);
      observer?.disconnect();
    };
  }, [hasWord]);

  return (
    <>
      {showTop && <div className={styles.top}>
        <SenseCardScrollFade edge="top" className={styles.fade}/>
      </div>}
      <header ref={tools} className={styles.toolbar}>{toolbar}</header>
      <div ref={title} className={styles.title}>
        {headword || <div className={styles.mask} aria-hidden="true"><i/><i/></div>}
      </div>
      <div className={styles.translation}>{translation}</div>
    </>
  );
}
