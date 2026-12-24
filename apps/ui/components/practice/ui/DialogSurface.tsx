"use client";

import {useBackLayer, useBackLayerVisible} from "@/components/navigation/useBackLayer";
import {ONBOARDING_PAUSE} from "@/lib/onboarding/signals";
import React, {forwardRef, useEffect, useImperativeHandle, useRef, type DialogHTMLAttributes} from "react";

let scrollLocks = 0;
let previousOverflow = "";

/** Native top-layer modal; deliberately stays in the themed DOM subtree. */
type Props = Omit<DialogHTMLAttributes<HTMLDialogElement>, "open" | "onClose"> & {
  backLayer?: boolean;
  onDismiss: () => void;
  initialFocusRef?: React.RefObject<HTMLElement>;
};

export const DialogSurface = forwardRef<HTMLDialogElement, Props>(function DialogSurface(props, ref) {
  return useBackLayerVisible() ? <VisibleDialog {...props} ref={ref}/> : null;
});

const VisibleDialog = forwardRef<HTMLDialogElement, Props>(function VisibleDialog({onDismiss, backLayer = true, initialFocusRef, onCancel, onClick, children, ...props}, forwardedRef) {
  const dismissRef=useRef(onDismiss);dismissRef.current=onDismiss;
  useEffect(()=>{const dismiss=()=>dismissRef.current();window.addEventListener(ONBOARDING_PAUSE,dismiss);return()=>window.removeEventListener(ONBOARDING_PAUSE,dismiss);},[]);
  const ref = useRef<HTMLDialogElement>(null);
  const closeChild = useBackLayer(backLayer && !("data-closing" in props && props["data-closing"]), onDismiss, 1);
  const initialFocusOnMount = useRef(initialFocusRef);
  // Capture before descendant autoFocus runs during commit, not after it has
  // moved focus into the dialog. Restoration must target the actual opener.
  const openerRef = useRef<HTMLElement | null>(typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null);
  useImperativeHandle(forwardedRef, () => ref.current!);
  useEffect(() => {
    const dialog = ref.current!;
    const opener = openerRef.current;
    if (!scrollLocks++) {
      previousOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = "hidden";
    }
    if (!dialog.open) dialog.showModal();
    initialFocusOnMount.current?.current?.focus({preventScroll: true});
    return () => {
      if (dialog.open) dialog.close();
      if (!--scrollLocks) document.documentElement.style.overflow = previousOverflow;
      if (opener?.isConnected) opener.focus({preventScroll: true});
    };
  }, []);
  return <dialog {...props} ref={ref} onCancel={event => {
    event.preventDefault();
    event.stopPropagation();
    if (closeChild()) return;
    if (onCancel) onCancel(event); else onDismiss();
  }} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onDismiss();
  }}>{children}</dialog>;
});
