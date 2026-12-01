"use client";
import React from "react";
import { createPortal } from "react-dom";

type ShortcutWindow = {
  host: HTMLDivElement | null;
  owner: string | null;
  showGeneral: () => void;
  close: () => void;
  attach: (owner: string, opener: HTMLElement | null, dismiss: () => void, resume: (opener:HTMLButtonElement) => boolean) => () => void;
};

export const AssistantShortcutContext = React.createContext<ShortcutWindow | null>(null);

/** Keep the editor or search in control of its conversation inside the app's single pane. */
export function useAssistantShortcut(active: boolean, scope: string | null, opener: React.RefObject<HTMLElement | null>,
  dismiss: () => void, resume: (opener:HTMLButtonElement) => void) {
  const sharedWindow = React.useContext(AssistantShortcutContext);
  const owner = React.useId();
  const operations = React.useRef({dismiss, resume});
  operations.current = {dismiss, resume};
  // A header shortcut can resume this conversation only while its search or sense is still current.
  const lifetime = React.useRef(0);
  React.useLayoutEffect(() => () => { lifetime.current++; }, [scope]);
  const attach = sharedWindow?.attach;
  React.useLayoutEffect(() => {
    if (!active || !attach) return;
    const generation = lifetime.current;
    return attach(owner, opener.current, () => operations.current.dismiss(), button => {
      if (generation !== lifetime.current) return false;
      operations.current.resume(button);
      return true;
    });
  }, [active, attach, opener, owner, scope]);
  const host = sharedWindow?.owner === owner ? sharedWindow.host : null;
  React.useLayoutEffect(() => {
    if (active && host) host.querySelector<HTMLElement>("[data-card-header-close]")?.focus({preventScroll:true});
  }, [active, host]);
  return {
    shared: Boolean(sharedWindow),
    close: sharedWindow?.close,
    render: (chat: React.ReactNode) => active && host && chat
      ? createPortal(chat, host) : null,
  };
}
