"use client";

import React, { useEffect, useRef, useState } from "react";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { removeDeviceData } from "@/lib/auth/deviceData";
import { DialogSurface } from "../ui/DialogSurface";
import { ActionButton } from "../ui/ActionButton";
import { PendingLabel } from "../ui/ReadPlaceholder";
import overlays from "../library/libraryOverlays.module.css";
import s from "./settings.module.css";

export function RemoveDeviceData({ userId, language, onSignOut, unsaved }: {
  userId: string;
  language: OnboardingLanguage;
  onSignOut: () => void | Promise<void>;
  unsaved: boolean;
}) {
  const copy = getInterfaceCatalog(language).features.deviceData;
  const [state, setState] = useState<"closed" | "confirm" | "busy" | "pending" | "failed">("closed");
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const blocked = useRef(unsaved);
  blocked.current = unsaved;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const busy = state === "busy";
  const dismiss = () => { if (!inFlight.current) setState("closed"); };
  const submit = async () => {
    if (inFlight.current || blocked.current) return;
    inFlight.current = true;
    setState("busy");
    const result = await removeDeviceData(userId, () => mounted.current && !blocked.current, onSignOut);
    inFlight.current = false;
    if (mounted.current) setState(result === "removed" ? "closed" : result);
  };

  return <>
    <div className={s.row}>
      <button type="button" className={s.signOut} aria-haspopup="dialog"
        onClick={() => setState("confirm")}>{copy.title}</button>
    </div>
    {state !== "closed" && <DialogSurface className={overlays.dialog} aria-label={copy.title} onDismiss={dismiss}>
      <div className={overlays.sheet}>
        <h2>{copy.title}</h2>
        <p className={overlays.hint}>{copy.confirm}</p>
        {(unsaved || state === "pending") && <p role="alert">{copy.pending}</p>}
        {state === "failed" && <p role="alert">{copy.failed}</p>}
        {busy && <span className="sr-only" role="status">{copy.busy}</span>}
        <footer className="flex-wrap">
          <ActionButton disabled={busy} onClick={dismiss}>{copy.cancel}</ActionButton>
          <button type="button" className={s.signOut} disabled={busy || unsaved} onClick={submit}>
            <PendingLabel pending={busy}>{copy.remove}</PendingLabel>
          </button>
        </footer>
      </div>
    </DialogSurface>}
  </>;
}
