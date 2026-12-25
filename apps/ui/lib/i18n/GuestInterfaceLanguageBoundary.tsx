"use client";
import type { ReactNode } from "react";
import { interfaceDirection } from "./registry";
import { GuestInterfaceLanguage } from "./guestInterfaceContext";
import { useResolvedInterfaceLanguage } from "./useInterfaceLanguage";

/** Guest collections use the device preferences, even after an account used this browser. */
export function GuestInterfaceLanguageBoundary({ children }: { children: ReactNode }) {
  const language = useResolvedInterfaceLanguage("device");
  return (
    <GuestInterfaceLanguage.Provider value={language}>
      <div className="contents" lang={language} dir={interfaceDirection(language)}>
        {children}
      </div>
    </GuestInterfaceLanguage.Provider>
  );
}
