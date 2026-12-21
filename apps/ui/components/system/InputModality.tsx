"use client";
import { useEffect } from "react";
/** Native dialogs and programmatic focus inherit the last input method, including Safari. */
export function InputModality() {
  useEffect(() => {
    const root = document.documentElement;
    const pointer = () => {
      root.dataset.inputModality = "pointer";
    };
    const keyboard = (event: KeyboardEvent) => {
      if (
        !event.metaKey &&
        !event.ctrlKey &&
        // WebKit uses Option+Tab to reach buttons when full keyboard access is off.
        (!event.altKey || event.key === "Tab") &&
        !["Shift", "Control", "Alt", "Meta"].includes(event.key)
      )
        root.dataset.inputModality = "keyboard";
    };
    document.addEventListener("pointerdown", pointer, true);
    document.addEventListener("keydown", keyboard, true);
    return () => {
      document.removeEventListener("pointerdown", pointer, true);
      document.removeEventListener("keydown", keyboard, true);
      delete root.dataset.inputModality;
    };
  }, []);
  return null;
}
