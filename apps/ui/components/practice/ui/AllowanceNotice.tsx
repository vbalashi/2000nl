"use client";

import React, { type ReactNode } from "react";
import { X } from "lucide-react";
import { IconAction } from "./IconAction";
import s from "./allowanceNotice.module.css";

export function AllowanceNotice({ children, action, dismissLabel, onDismiss, className }: {
  children: ReactNode;
  action?: ReactNode;
  dismissLabel: string;
  onDismiss: () => void;
  className?: string;
}) {
  return (
    <div className={className ? `${s.notice} ${className}` : s.notice}>
      <div>
        <div role="status">{children}</div>
        {action}
      </div>
      <IconAction className={s.dismiss} label={dismissLabel} onClick={onDismiss}>
        <X size={15} aria-hidden="true" />
      </IconAction>
    </div>
  );
}
