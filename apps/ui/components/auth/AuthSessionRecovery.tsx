"use client";

import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";

export function AuthSessionRecovery({ onRetry }: { onRetry?: () => void }) {
  const catalog = getInterfaceCatalog(useInterfaceLanguage());

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
      <p role="status">{catalog.features.authPages.sessionUnavailable}</p>
      {onRetry && (
        <button type="button" className="font-semibold underline" onClick={onRetry}>
          {catalog.common.retry}
        </button>
      )}
    </div>
  );
}
