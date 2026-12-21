"use client";

import React, { useCallback, useLayoutEffect, useRef, useState } from "react";
import { SenseCardScrollFade } from "@/components/training/SenseCardChrome";
import s from "./overviewScroll.module.css";

type Props = {
  scrollRef: React.RefObject<HTMLDivElement>;
  label: string;
  hero: React.ReactNode;
  tools?: React.ReactNode;
  children: React.ReactNode;
  // Preserve the saved-training list's existing page buttons in the full layout.
  pageLabels?: { top: string; bottom: string };
};

// Leave room for two ordinary rows and the edge hints, even with a tall translated cover.
const minimumListHeight = 136;

export function OverviewScroll({ scrollRef, label, hero, tools, children, pageLabels }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const cover = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinnedHeight = useRef(0);
  const [above, setAbove] = useState(false);
  const [below, setBelow] = useState(false);

  const updateEdges = useCallback(() => {
    const view = scrollRef.current!;
    const end = view.scrollHeight - view.clientHeight;
    setAbove(end > 1 && view.scrollTop > 1);
    setBelow(end > 1 && view.scrollTop < end - 1);
  }, [scrollRef]);

  useLayoutEffect(() => {
    const root = frame.current!;
    const view = scrollRef.current!;
    const header = cover.current!;
    const controls = toolbar.current!;
    const viewport = window.visualViewport;

    function measure() {
      // A software keyboard can shrink only the visual viewport. Keep browser zoom and pan native.
      const bounds = root.getBoundingClientRect();
      const clipped = viewport && viewport.scale === 1 && viewport.height < window.innerHeight - 100;
      const top = clipped ? Math.max(0, viewport.offsetTop - bounds.top) : 0;
      const bottom = clipped ? Math.max(0, bounds.bottom - viewport.offsetTop - viewport.height) : 0;
      const available = bounds.height - top - bottom;
      const heroHeight = header.getBoundingClientRect().height;
      const fullHeight = heroHeight + controls.getBoundingClientRect().height;
      const limit = available - minimumListHeight;
      const pin = fullHeight <= limit ? "all" : heroHeight <= limit ? "hero" : "none";
      pinnedHeight.current = pin === "all" ? fullHeight : pin === "hero" ? heroHeight : 0;
      root.dataset.pinned = pin;
      root.style.setProperty("--inset-top", top + "px");
      root.style.setProperty("--inset-bottom", bottom + "px");
      root.style.setProperty("--cover-height", heroHeight + "px");
      root.style.setProperty("--pinned-height", pinnedHeight.current + "px");

      // Keep search and the first result together as the keyboard opens.
      // If the whole toolbar fits, align it just below the top hint.
      const field = document.activeElement;
      if (pin !== "all" && field instanceof HTMLInputElement && controls.contains(field)) {
        const input = field.getBoundingClientRect();
        const start = bounds.top + top + pinnedHeight.current + 16;
        const end = Math.max(start + input.height, bounds.bottom - bottom - minimumListHeight);
        if (input.top < start) view.scrollTop += input.top - start;
        else if (input.bottom > end) {
          view.scrollTop += Math.max(input.bottom - end, controls.getBoundingClientRect().top - start);
        }
      }
      updateEdges();
    }

    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    for (const element of [root, header, controls, content.current!]) observer?.observe(element);
    viewport?.addEventListener("resize", measure);
    viewport?.addEventListener("scroll", measure);
    measure();
    return () => {
      observer?.disconnect();
      viewport?.removeEventListener("resize", measure);
      viewport?.removeEventListener("scroll", measure);
    };
  }, [scrollRef, updateEdges]);

  function jumpToEdge(event: React.KeyboardEvent<HTMLDivElement>) {
    // WebKit can stop native End at the old viewport boundary after the
    // software keyboard resizes the list. Only own keys on the list itself.
    if (event.target !== event.currentTarget || event.defaultPrevented ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        (event.key !== "Home" && event.key !== "End")) return;
    event.preventDefault();
    const view = event.currentTarget;
    view.scrollTop = event.key === "Home" ? 0 : view.scrollHeight;
    updateEdges();
  }

  function edge(side: "top" | "bottom") {
    const page = () => {
      const view = scrollRef.current!;
      const distance = (view.clientHeight - pinnedHeight.current) * .7;
      view.scrollBy({top: side === "top" ? -distance : distance,
        behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
    };
    return <SenseCardScrollFade edge={side} className={s.edge}
      action={pageLabels && {label: pageLabels[side], onClick: page}} />;
  }

  return <div className={s.frame} ref={frame}>
    <div ref={scrollRef} className={s.scroll} role="group" aria-label={label}
      tabIndex={above || below ? 0 : undefined} onScroll={updateEdges} onKeyDown={jumpToEdge} data-overview-scroll="">
      <div className={s.cover} ref={cover}>{hero}</div>
      <div className={s.tools} ref={toolbar}>{tools}</div>
      <div className={s.content} ref={content}>{children}</div>
    </div>
    {above && edge("top")}
    {below && edge("bottom")}
  </div>;
}
