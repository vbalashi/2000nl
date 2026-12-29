"use client";

import React, { useEffect, useState } from "react";

import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import { getUiMessages } from "@/lib/uiMessages";

export function OfflineBanner() {
  const language = useInterfaceLanguage();
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    const updateStatus = () => {
      setIsOffline(!navigator.onLine);
    };

    updateStatus();

    window.addEventListener("pageshow", updateStatus);
    window.addEventListener("online", updateStatus);
    window.addEventListener("offline", updateStatus);

    return () => {
      window.removeEventListener("pageshow", updateStatus);
      window.removeEventListener("online", updateStatus);
      window.removeEventListener("offline", updateStatus);
    };
  }, []);

  if (!isOffline) {
    return null;
  }

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-0 z-50 flex items-center justify-center bg-amber-100 px-4 pb-2 pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] text-center text-sm font-semibold text-amber-900 shadow-sm"
      role="status"
      aria-live="polite"
    >
      {getUiMessages(language).system.offline}
    </div>
  );
}
