"use client";
import { useBackLayer, useBackLayerVisible } from "@/components/navigation/useBackLayer";
import {ONBOARDING_PAUSE} from "@/lib/onboarding/signals";

import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import s from "../library/libraryOverlays.module.css";

export type ActionMenuItem = {
  id: string;
  label: string;
  separatorBefore?: boolean;
  description?: string;
  icon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  checked?: boolean;
  disabled?: boolean;
  onSelect: () => void;
};

type ActionMenuProps = {
  anchor: HTMLButtonElement;
  title: string;
  notice?: string;
  showTitle?: boolean;
  /** Keep a card menu anchored while its scrollable sheet settles. */
  followAnchor?: boolean;
  language: string;
  items: ActionMenuItem[];
  onClose: () => void;
};

export function ActionMenu(props: ActionMenuProps) {
  const visible = useBackLayerVisible();
  const {onClose} = props;
  // A portal can outlive its tab. Release it and forget its anchor on hide.
  useLayoutEffect(() => {
    if (!visible) onClose();
  }, [visible, onClose]);
  return visible ? <VisibleActionMenu {...props}/> : null;
}

/** Anchored native popover stays above dialogs and inherits their theme. */
function VisibleActionMenu({ anchor, title, language, items, onClose, notice, showTitle, followAnchor = false }: ActionMenuProps) {
  useBackLayer(true, onClose, 3);
  const descriptionId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{top: number; left: number} | null>(null);
  const onCloseRef = useRef(onClose);
  const focused = useRef(false);
  const lastFocusedItem = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  const signature = [notice ?? "", ...items.map(item => `${item.id}:${item.label}:${item.description ?? ""}`)].join("|");
  const place = React.useCallback(() => {
    const menu = ref.current;
    if (!menu) return;
    const box = menu.getBoundingClientRect(), trigger = anchor.getBoundingClientRect();
    const alignLeft = (getComputedStyle(anchor).direction === "rtl") !== Boolean(showTitle);
    const inlineEnd = alignLeft ? trigger.left : trigger.right - box.width;
    const left = Math.max(12, Math.min(inlineEnd, window.innerWidth - box.width - 12));
    const top = trigger.bottom + 8 + box.height <= window.innerHeight - 12
      ? trigger.bottom + 8 : Math.max(12, trigger.top - box.height - 8);
    setPosition(current => current?.left === left && current.top === top ? current : {left,top});
  }, [anchor, showTitle]);
  useLayoutEffect(() => {
    const menu = ref.current!;
    focused.current = false;
    lastFocusedItem.current = null;
    menu.showPopover?.();
    const dismiss = (event: Event) => {
      if (event.type === "scroll" && event.target instanceof Node) {
        if (menu.contains(event.target)) return;
        if (followAnchor && !event.target.contains(anchor)) return;
      }
      if (followAnchor && anchor.isConnected) { place(); return; }
      onCloseRef.current();
    };
    const outside = (event: PointerEvent) => {
      if (!menu.contains(event.target as Node) && !anchor.contains(event.target as Node)) onCloseRef.current();
    };
    const toggled = (event: Event) => {
      if ((event as Event & {newState?: string}).newState === "closed") onCloseRef.current();
    };
    // WebKit can leave focus on the article scroll region after a pointer
    // click. Escape must dismiss the popover before its containing dialog.
    const dialog = anchor.closest("dialog");
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || menu.contains(event.target as Node)) return;
      if (event.target instanceof Element && event.target.closest("dialog") === dialog && menu.matches(":popover-open")) {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    dialog?.addEventListener("keydown", escape, true);
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    menu.addEventListener("toggle", toggled);
    const visibility = followAnchor && typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(([entry]) => { if (entry && !entry.isIntersecting) onCloseRef.current(); })
      : null;
    visibility?.observe(anchor);
    return () => {
      dialog?.removeEventListener("keydown", escape, true);
      visibility?.disconnect();
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
      menu.removeEventListener("toggle", toggled);
      menu.hidePopover?.();
    };
  }, [anchor, followAnchor, place]);
  // Updating action availability must not hide/reopen the native popover.
  // Only changes to its content require a fresh geometry measurement.
  useLayoutEffect(place, [place, signature]);
  useLayoutEffect(() => {
    if (position && !focused.current) {
      const first = ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
      if (first) { first.focus({preventScroll: true}); focused.current = true; }
    }
  }, [position]);
  // Native disabling blurs a menu item. Restore that same item after a brief
  // authority fence, without moving focus away from another active control.
  React.useEffect(()=>{const close=()=>onCloseRef.current();window.addEventListener(ONBOARDING_PAUSE,close);return()=>window.removeEventListener(ONBOARDING_PAUSE,close);},[]);
  const availability = items.map(item => `${item.id}:${Boolean(item.disabled)}`).join("|");
  useLayoutEffect(() => {
    const item = lastFocusedItem.current;
    if (item?.isConnected && !item.disabled && document.activeElement === document.body) {
      item.focus({preventScroll: true});
    }
  }, [availability]);
  return createPortal(<div ref={ref} popover="auto" role="menu" aria-label={title} lang={language}
    data-titled={showTitle || undefined} className={s.menu} style={{...position, visibility: position ? "visible" : "hidden"}}
    onClick={event => event.stopPropagation()}
    onFocusCapture={event => {
      if (event.target instanceof HTMLButtonElement) lastFocusedItem.current = event.target;
    }}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === "Escape" || event.key === "Tab") {
        if (event.key === "Escape") event.preventDefault();
        onCloseRef.current(); return;
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
        : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }}>
    {showTitle && <strong className={s.menuTitle}>{title}</strong>}
    {notice && <p className={s.menuNotice} aria-hidden={!showTitle} role={showTitle ? "status" : undefined}>{notice}</p>}
    {items.map(item => <React.Fragment key={item.id}>{item.separatorBefore && <div role="separator" className={s.menuSeparator}/>}<button type="button" role={item.checked===undefined?"menuitem":"menuitemradio"} aria-checked={item.checked} data-menu-action={item.id} disabled={item.disabled} aria-label={item.label} aria-describedby={item.description ? `${descriptionId}-${item.id}` : undefined} onClick={item.onSelect}>
      {item.icon}<span className={s.menuCopy}>{item.label}{item.description && <span id={`${descriptionId}-${item.id}`} className={s.menuDescription}>{item.description}</span>}</span>{item.trailingIcon && <span className={s.menuTrailing}>{item.trailingIcon}</span>}
    </button></React.Fragment>)}
  </div>, anchor.closest("dialog") || anchor.closest("[data-practice-palette]") || document.body);
}
