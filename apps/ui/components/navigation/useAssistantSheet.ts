import React from "react";

/** Anchor the sheet inside the workspace, below session chrome when present. */
export function useAssistantSheet(
  workspaceRef: React.RefObject<HTMLDivElement>,
  panelRef: React.RefObject<HTMLDivElement>,
  trainingAssistant: boolean,
  onDismiss?: () => void,
) {
  const gesture = React.useRef<{ pointerId: number; startY: number }>();

  React.useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    const panel = panelRef.current;
    if (!workspace || !panel) return;
    const sessionHeader = trainingAssistant ? workspace.querySelector("[data-training-session-header]") : null;
    const viewport = window.visualViewport;
    const update = () => {
      const area = workspace.getBoundingClientRect();
      const top = sessionHeader ? sessionHeader.getBoundingClientRect().bottom - area.top : 0;
      panel.style.setProperty("--assistant-sheet-top", `${Math.max(0, top)}px`);
      const bottom = viewport?.scale === 1 ? area.bottom - viewport.height - viewport.offsetTop : 0;
      panel.style.setProperty("--assistant-sheet-bottom", `${Math.max(0, bottom)}px`);
    };
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(update);
    if (sessionHeader) observer?.observe(sessionHeader);
    observer?.observe(workspace);
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    update();
    return () => {
      observer?.disconnect();
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      panel.style.removeProperty("--assistant-sheet-top");
      panel.style.removeProperty("--assistant-sheet-bottom");
    };
  }, [trainingAssistant, panelRef, workspaceRef]);

  function finish(event: React.PointerEvent, cancelled: boolean) {
    const drag = gesture.current;
    if (drag?.pointerId !== event.pointerId) return;
    gesture.current = undefined;
    panelRef.current?.removeAttribute("data-dragging");
    panelRef.current?.style.removeProperty("--assistant-drag-y");
    if (!cancelled && event.clientY - drag.startY >= 72) onDismiss?.();
  }

  return {
    onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
      if (!event.isPrimary || event.button !== 0) return;
      gesture.current = { pointerId: event.pointerId, startY: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
      const drag = gesture.current;
      if (drag?.pointerId !== event.pointerId) return;
      const panel = panelRef.current;
      if (!panel) return;
      panel.dataset.dragging = "true";
      panel.style.setProperty("--assistant-drag-y", `${Math.max(0, event.clientY - drag.startY)}px`);
    },
    onPointerUp: (event: React.PointerEvent) => finish(event, false),
    onPointerCancel: (event: React.PointerEvent) => finish(event, true),
    onLostPointerCapture: (event: React.PointerEvent) => finish(event, true),
  };
}
