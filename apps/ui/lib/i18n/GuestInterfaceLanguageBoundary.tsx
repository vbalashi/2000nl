"use client";
import type { ReactNode } from "react";
import { StartupStatus } from "@/components/training/pilot/StartupStatus";
import { interfaceDirection } from "./registry";
import { GuestInterfaceLanguage } from "./guestInterfaceContext";
import { useResolvedInterfaceLanguage } from "./useInterfaceLanguage";

/** Guest collections use the device preferences, even after an account used this browser. */
export function GuestInterfaceLanguageBoundary({ children }: { children: ReactNode }) {
  const language = useResolvedInterfaceLanguage("device");
  // A previous account may have preloaded a different catalog. Do not mount
  // the one-time introduction in English while the device catalog loads.
  if (!language) return <StartupStatus copyVisible={false} />;
  return (
    <GuestInterfaceLanguage.Provider value={language}>
      <div className="contents" lang={language} dir={interfaceDirection(language)}>
        {children}
      </div>
    </GuestInterfaceLanguage.Provider>
  );
}
