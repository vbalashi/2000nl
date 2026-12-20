"use client";
import React from "react";
import styles from "./illustration.module.css";

/** Keep the complete list measurable when the window, language or font changes.
 * Clipping also keeps the omitted rows out of the card's scroll range. */
export function FittingExamples({children, reading, footer}: {
  children: React.ReactNode;
  footer?: React.RefObject<HTMLElement | null>;
  reading: React.RefObject<HTMLDivElement | null>;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const viewport = reading.current;
    const frame = box.current;
    const list = frame?.firstElementChild;
    if (!viewport || !frame || !list || !viewport.clientHeight) return;
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-kind="example"]'))
      .filter(row => !row.parentElement?.closest('[data-kind="example"]'));
    const action = footer?.current;
    const measure = () => {
      const start = frame.getBoundingClientRect().top;
      const reserved = action
        ? action.getBoundingClientRect().height + (parseFloat(getComputedStyle(action).marginTop) || 0)
        : 0;
      const limit = viewport.getBoundingClientRect().top + viewport.clientHeight
        - parseFloat(getComputedStyle(viewport).paddingBottom) - viewport.scrollTop - reserved;
      let height = 0;
      let count = 0;
      let folded = 0;
      for (const row of rows) {
        // Budget the full translation even when the user has folded it.
        for (const reveal of row.querySelectorAll<HTMLElement>('[aria-hidden] > .overflow-hidden')) {
          folded += Math.max(0, reveal.scrollHeight - reveal.clientHeight);
        }
        const bottom = row.getBoundingClientRect().bottom;
        // The first example provides context even on a short screen. Only
        // additional pairs must fit without extending the scroll range.
        if (count > 0 && Math.ceil(bottom + folded) > limit) break;
        height = Math.ceil(bottom - start);
        count++;
      }
      frame.style.height = height + "px";
      frame.dataset.visibleExamples = String(count);
      frame.inert = !count;
      rows.forEach((row,index) => { row.inert = index >= count; });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    if (action) observer.observe(action);
    for (const element of [viewport, list, ...rows, ...viewport.children]) observer.observe(element);
    return () => observer.disconnect();
  });
  return <div ref={box} className={styles.fit}><div>{children}</div></div>;
}
