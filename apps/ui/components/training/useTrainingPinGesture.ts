import React from "react";

const holdMs = 2000;

export function useTrainingPinGesture(pin: {
  pinned: boolean;
  toggle: () => void;
  unlockAudio?: () => void;
} | undefined, disabled: boolean, activate: () => void) {
  const press = React.useRef<{
    id: number;
    x: number;
    y: number;
    touch: boolean;
    unlockAudio?: () => void;
    timer: ReturnType<typeof setTimeout>;
    held: boolean;
  } | null>(null);

  const cancel = React.useCallback(() => {
    if (press.current) clearTimeout(press.current.timer);
  }, []);
  const canPin = Boolean(pin) && !disabled;
  React.useEffect(() => cancel, [cancel, canPin]);

  return {
    onPointerDown(event: React.PointerEvent<HTMLButtonElement>) {
      if (!canPin || !pin || !event.isPrimary) return;
      cancel();
      press.current = null;
      if (event.button !== 0 || event.shiftKey) return;
      const { pointerId, clientX, clientY } = event;
      press.current = {
        id: pointerId, x: clientX, y: clientY, held: false,
        touch: event.pointerType === "touch",
        unlockAudio: !pin.pinned ? pin.unlockAudio : undefined,
        timer: setTimeout(() => {
          if (!press.current) return;
          press.current.held = true;
          pin.toggle();
        }, holdMs),
      };
    },
    onPointerMove(event: React.PointerEvent<HTMLButtonElement>) {
      const start = press.current;
      if (start?.id === event.pointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancel();
    },
    onPointerLeave(event: React.PointerEvent<HTMLButtonElement>) {
      if (press.current?.id === event.pointerId) cancel();
    },
    onPointerCancel(event: React.PointerEvent<HTMLButtonElement>) {
      if (press.current?.id === event.pointerId) {
        cancel();
        press.current = null;
      }
    },
    onPointerUp(event: React.PointerEvent<HTMLButtonElement>) {
      if (press.current?.id !== event.pointerId) return;
      cancel();
      if (press.current.held) press.current.unlockAudio?.();
    },
    onContextMenu(event: React.MouseEvent<HTMLButtonElement>) {
      if (pin && press.current?.touch) event.preventDefault();
    },
    onClick(event: React.MouseEvent<HTMLButtonElement>) {
      const current = press.current;
      cancel();
      press.current = null;
      if (event.detail > 0 && current?.held) {
        current.unlockAudio?.();
        return;
      }
      if (pin && event.shiftKey) {
        if (!pin.pinned) pin.unlockAudio?.();
        pin.toggle();
        return;
      }
      pin?.unlockAudio?.();
      activate();
    },
  };
}
