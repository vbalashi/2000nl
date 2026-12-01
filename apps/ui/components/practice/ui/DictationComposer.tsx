"use client";

import React, { type ComponentProps, type ComponentPropsWithRef, type ReactNode } from "react";
import { ArrowUp, Mic, Square, X } from "lucide-react";
import { DictationWaveform } from "@/lib/audio/DictationWaveform";
import type { useAzureDictation } from "@/lib/audio/useAzureDictation";
import type { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { AllowanceNotice } from "./AllowanceNotice";
import { IconAction } from "./IconAction";
import styles from "./dictationComposer.module.css";

type Props = {
  quiet?: boolean;
  issueDismissLabel?: string;
  input: ComponentPropsWithRef<"textarea">;
  dictation: ReturnType<typeof useAzureDictation>;
  speech: ReturnType<typeof getInterfaceCatalog>["features"]["dictation"];
  recordLabel: string;
  recordDisabled?: boolean;
  onRecord?: () => void;
  leadingAction?: ReactNode;
  children?: ReactNode;
  send?: Omit<ComponentProps<typeof IconAction>, "children" | "type">;
};

export function DictationComposer({
  quiet = false, issueDismissLabel, input, dictation, speech, recordLabel, recordDisabled = !dictation.supported,
  onRecord, leadingAction, children, send,
}: Props) {
  const { status, issue, analyser, toggle, cancel } = dictation;
  const active = status !== "idle";
  const recording = status === "recording";
  const statusText = active ? speech[status] : issue ? speech[issue] : "";

  return (
      <div className={styles.composer} data-quiet={quiet || undefined} data-dictating={active} onKeyDown={event => {
        if (event.key !== "Escape" || !active || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (recording) void toggle();
        else cancel();
      }}>
        <textarea {...input} className={`${styles.input} ${input.className ?? ""}`} />
        {children}
        <div className={styles.toolbar} data-recording={active}>
          {active ? (
            <IconAction className={styles.control} label={speech.cancel} title={speech.cancel} onClick={cancel}>
              <X size={18} aria-hidden="true" />
            </IconAction>
          ) : leadingAction}
          <div className={styles.meter}>
            {recording && analyser && <DictationWaveform analyser={analyser} className={styles.waveform} />}
            {active && <span role="status" className={recording ? "sr-only" : styles.status}>{statusText}</span>}
          </div>
          <IconAction
            className={styles.control}
            label={active ? speech.stop : recordLabel}
            title={active ? speech.stop : recordLabel}
            disabled={active ? !recording : recordDisabled}
            aria-keyshortcuts={recording ? "Escape" : undefined}
            onClick={active || !onRecord ? () => void toggle() : onRecord}
          >
            {active ? <Square size={13} fill="currentColor" aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
          </IconAction>
          {send && (
            <IconAction {...send} type="submit" className={styles.send} disabled={active || send.disabled}>
              <ArrowUp size={18} aria-hidden="true" />
            </IconAction>
          )}
        </div>
        {issue && !active && !issueDismissLabel && <small role="status" className={styles.issue}>{statusText}</small>}
        {issue && !active && issueDismissLabel && <AllowanceNotice className={styles.floatingIssue}
          dismissLabel={issueDismissLabel} onDismiss={dictation.dismissIssue}>{statusText}</AllowanceNotice>}
      </div>
  );
}
