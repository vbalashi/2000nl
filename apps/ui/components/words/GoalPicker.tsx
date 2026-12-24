"use client";

import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import overlay from "@/components/practice/library/libraryOverlays.module.css";
import { formatUiCount, getUiMessages } from "@/lib/uiMessages";
import { useWordMapCopy } from "./copy";
import type { WordGoal, WordMapProps } from "./types";
import s from "./goalPicker.module.css";

type InitialFocus = "current" | "first" | "last";

function GoalMark() {
  return (
    <svg className={s.target} width="20" height="20" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="10.5" cy="13.5" r="8.5" fill="currentColor" fillOpacity=".08" stroke="none" />
      <path d="M13.4 5.5a8.5 8.5 0 1 0 5.1 5.1M11.5 9a4.6 4.6 0 1 0 3.5 3.5" />
      <circle cx="10.5" cy="13.5" r="1.55" fill="currentColor" stroke="none" />
      <path d="m10.5 13.5 6.7-6.7m0 0 .2-2.7 3-2.6-.1 2.2 2.2-.1-2.6 3z" />
    </svg>
  );
}

function focusItem(menu: HTMLDivElement, item?: HTMLButtonElement | null) {
  if (!item) return;
  item.focus({ preventScroll: true });
  const top = menu.getBoundingClientRect().top + menu.clientTop;
  const bottom = top + menu.clientHeight;
  const row = item.getBoundingClientRect();
  if (row.top < top) menu.scrollTop += row.top - top;
  else if (row.bottom > bottom) menu.scrollTop += row.bottom - bottom;
}

function placeMenu(menu: HTMLDivElement, rows: HTMLDivElement, button: HTMLButtonElement) {
  const gutter = 12;
  const gap = 4;
  const trigger = button.getBoundingClientRect();
  const width = menu.offsetWidth;
  const bottom = button.closest("section")?.getBoundingClientRect().bottom || window.innerHeight;
  const below = Math.min(window.innerHeight, bottom) - trigger.bottom - gap - gutter;
  const above = trigger.top - gap - gutter;
  const contentHeight = menu.offsetHeight + rows.scrollHeight - rows.clientHeight;
  const openBelow = contentHeight <= below || below >= above;
  menu.style.maxHeight = `${Math.max(0, openBelow ? below : above)}px`;
  menu.style.top = `${openBelow ? trigger.bottom + gap : trigger.top - gap - menu.offsetHeight}px`;
  menu.style.left = `${Math.max(gutter, Math.min(trigger.right - width, window.innerWidth - width - gutter))}px`;
}

export function GoalPicker({ goal, goals, savedGoalKey = goal.key, onGoal }: {
  goal: WordGoal; goals: WordGoal[]; savedGoalKey?: string; onGoal: WordMapProps["onGoal"];
}) {
  const copy = useWordMapCopy();
  const id = useId();
  const hintId = `${id}-hint`;
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<InitialFocus | null>(null);
  const showingAnotherGoal = goal.key !== savedGoalKey;
  const groups = new Map<string, WordGoal[]>();
  for (const option of goals) {
    const group = groups.get(option.section);
    if (group) group.push(option);
    else groups.set(option.section, [option]);
  }

  useLayoutEffect(() => {
    const popup = menu.current;
    const list = rows.current;
    const button = trigger.current;
    if (!open || !popup || !list || !button) return;
    popup.showPopover?.();
    placeMenu(popup, list, button);
    const items = list.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]");
    focusItem(list, open === "last" ? items[items.length - 1]
      : (open === "current" ? list.querySelector<HTMLButtonElement>("[aria-checked=true]") : null) ?? items[0]);

    const pointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !popup.contains(event.target) && !button.contains(event.target)) setOpen(null);
    };
    const place = (event: Event) => {
      if (event.target instanceof Node && popup.contains(event.target)) return;
      placeMenu(popup, list, button);
    };
    document.addEventListener("pointerdown", pointerDown, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("pointerdown", pointerDown, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      if (popup.isConnected) popup.hidePopover?.();
    };
  }, [open]);

  function close() {
    trigger.current?.focus({ preventScroll: true });
    setOpen(null);
  }

  useBackLayer(Boolean(open), close);

  function navigate(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" || (event.key === "Tab" && event.shiftKey)) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const list = rows.current!;
    const items = [...list.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")];
    const index = items.findIndex(item => item === document.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    focusItem(list, items[next]);
  }

  return (
    <div className={s.picker}>
      <button ref={trigger} type="button" className={s.trigger} aria-label={`${copy.goal}: ${goal.label}`}
        aria-haspopup="menu" aria-expanded={Boolean(open)} aria-controls={open ? id : undefined}
        onClick={() => open ? close() : setOpen("current")}
        onKeyDown={event => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(event.key === "ArrowDown" ? "first" : "last");
        }}>
        <GoalMark />
        <span>{goal.label}</span><ChevronDown className={s.chevron} size={14} aria-hidden="true" />
      </button>
      {open && <div ref={menu} id={id} role="menu" aria-label={copy.goal} aria-describedby={hintId} lang={copy.locale} popover="manual"
        className={`${overlay.menu} ${s.menu}`} onKeyDown={navigate}
        onBlur={event => {
          const next = event.relatedTarget;
          if (next !== trigger.current && !event.currentTarget.contains(next)) setOpen(null);
        }}>
        <p id={hintId} className={overlay.menuNotice}>
          {showingAnotherGoal ? copy.goalPreviewHint : copy.goalHint}
        </p>
        <div ref={rows} className={s.rows}>
          {[...groups].map(([section, options], index) => {
            const heading = `${id}-${index}`;
            return <div key={section} role="group" aria-labelledby={heading} className={s.group}>
              <div className={s.heading}>
                <span id={heading}>{section}</span>
                {index === 0 && <span aria-hidden>{copy.catalog.senseCard.sections.meanings}</span>}
              </div>
              {options.map(option => {
                const label = option.key.startsWith("u") && option.key !== "uA1" ? `${option.label} ${copy.inclusive}` : option.label;
                const count = formatUiCount(copy.locale, option.total, getUiMessages(copy.locale).library, "meaning");
                const selected = option.key === goal.key;
                return <button key={option.key} type="button" className={s.option} role="menuitemradio" tabIndex={-1}
                  aria-label={`${label} · ${count}`} aria-checked={selected} onClick={() => {
                    close();
                    if (!selected || showingAnotherGoal) onGoal(option.key);
                  }}>
                  <span className={s.label}>{label}</span>
                  <span className={s.count}>{option.total}</span>
                  <span className={s.tick} aria-hidden="true">{selected && <Check size={15} />}</span>
                </button>;
              })}
            </div>;
          })}
        </div>
      </div>}
    </div>
  );
}
