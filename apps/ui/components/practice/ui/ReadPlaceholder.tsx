import React from "react";
import s from "../article/translationFeedback.module.css";

/** Keep the localized read status accessible without painting a line of copy. */
export function ReadPlaceholder({label, inline = false, multiline = false, className = ""}: {
  label: string;
  inline?: boolean;
  multiline?: boolean;
  className?: string;
}) {
  return (
    <span role="status" aria-label={label} data-read-placeholder=""
      className={`${s.placeholder} ${inline ? s.inline : "w-full"} ${className}`}>
      <span aria-hidden="true" className={`${s.line} ${s.shimmer}`} />
      {multiline && <span aria-hidden="true" className={`${s.line} ${s.shimmer}`} />}
    </span>
  );
}

/** Preserve the normal button's intrinsic width and accessible action name. */
export function PendingLabel({pending, children}: {pending: boolean; children: React.ReactNode}) {
  if (!pending) return <>{children}</>;
  return <span aria-busy="true" className="relative inline-block">
    <span className="opacity-0">{children}</span>
    <span aria-hidden="true" className={`absolute inset-x-0 top-1/2 h-3 -translate-y-1/2 rounded ${s.shimmer}`} />
  </span>;
}
