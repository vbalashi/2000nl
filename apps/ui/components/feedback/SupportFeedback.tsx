"use client";

import React, { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowUp, Check, CircleCheck, ChevronDown, File, Image as ImageIcon, Info, Mic, Paperclip, X } from "lucide-react";
import { ActionMenu } from "@/components/practice/ui/ActionMenu";
import { IconAction } from "@/components/practice/ui/IconAction";
import { DictationWaveform } from "@/lib/audio/DictationWaveform";
import { SettingsPanel } from "@/components/practice/settings/SettingsLayout";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { appVersionInfo } from "@/lib/appVersion";
import { useAzureDictation } from "@/lib/audio/useAzureDictation";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import { getUiMessages } from "@/lib/uiMessages";
import { SupportFeedbackHistory } from "./SupportFeedbackHistory";
import styles from "./supportFeedback.module.css";

const accept = ["image/png", "image/jpeg", "image/webp"];
const descriptionLimit = 5000;

function deviceData(language: string, section?: string) {
  const build = appVersionInfo();
  return {
    browser: navigator.userAgent,
    language: navigator.language,
    interfaceLanguage: language,
    section,
    appVersion: build.version,
    appCommit: build.commit,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    mode: window.matchMedia("(display-mode: standalone)").matches ? "standalone" : "browser",
    windowWidth: window.innerWidth,
    windowHeight: window.innerHeight,
    screenWidth: screen.width,
    screenHeight: screen.height,
    scale: window.devicePixelRatio,
    online: navigator.onLine,
  };
}

function AttachmentPreview({ file }: { file: File }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  /* eslint-disable-next-line @next/next/no-img-element -- Local object URL. */
  return url ? <img src={url} alt="" width={60} height={48} /> : null;
}

export function SupportFeedback({ language, userId, email, origin, visible }: {
  language: OnboardingLanguage; userId: string; email: string; origin?: string; visible: boolean;
}) {
  const copy = getUiMessages(language).supportFeedback;
  const tabGroup = useId();
  const [tab, setTab] = useState<"compose" | "history">("compose");
  const composing = tab === "compose";
  const historyTab = useRef<HTMLButtonElement>(null);
  const composeTab = useRef<HTMLButtonElement>(null);
  const speech = getInterfaceCatalog(language).features.dictation;
  const [pickerAnchor, setPickerAnchor] = useState<HTMLButtonElement | null>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const photosInput = useRef<HTMLInputElement>(null);
  const [description, setDescription] = useState("");
  const [attachments, setAttachments] = useState<File[]>([]);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [receipt, setReceipt] = useState("");
  const [error, setError] = useState<"failed" | "fileFailed" | "limits" | null>(null);
  const [failedFile, setFailedFile] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const submission = useRef<{ id: string; controller?: AbortController } | null>(null);
  const [dictationExhausted, setDictationExhausted] = useState(false);
  const mic = useAzureDictation(text => setDescription(value => [value, text].filter(Boolean).join(" ").slice(0, descriptionLimit)), () => setDictationExhausted(true), userId);
  const cancelDictation = mic.cancel;
  useEffect(() => {
    if (!visible || !composing) {
      cancelDictation();
      setPickerAnchor(null);
    }
  }, [cancelDictation, composing, visible]);
  useEffect(() => () => submission.current?.controller?.abort(), []);

  function addFiles(files: File[]) {
    if (!files.length || submission.current?.controller) return;
    if (files.length + attachments.length > 3 || files.some(file => !accept.includes(file.type) || !file.size || file.size > 10 * 1024 * 1024)) {
      setError("limits");
      return;
    }
    setAttachments([...attachments, ...files]);
    setError(null);
    setFailedFile(null);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!description.trim() || submission.current?.controller || mic.status !== "idle") return;
    const id = submission.current?.id ?? crypto.randomUUID();
    const controller = new AbortController();
    submission.current = { id, controller };
    setBusy(true);
    setError(null);
    setFailedFile(null);
    setReceipt("");
    try {
      const headers = new Headers(await authenticatedJsonHeaders(userId));
      headers.delete("content-type");
      const body = new FormData();
      body.set("id", id);
      body.set("description", description);
      if (includeDiagnostics) body.set("diagnostics", JSON.stringify(deviceData(language, origin)));
      for (const file of attachments) body.append("file", file);
      const response = await fetch("/api/feedback/support", { method: "POST", headers, body, signal: controller.signal });
      const data = await response.json();
      if (!response.ok || data.id !== id) {
        if (typeof data.index === "number" && data.index >= 0 && data.index < attachments.length) {
          setFailedFile(data.index);
          setError("fileFailed");
          return;
        }
        throw new Error("Submission failed");
      }
      setReceipt(id);
      setDescription("");
      setAttachments([]);
      submission.current = null;
    } catch {
      if (!controller.signal.aborted) setError("failed");
    } finally {
      if (submission.current?.controller === controller) submission.current = { id };
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <SettingsPanel title={copy.title}>
      <div className={styles.tabs} role="tablist" aria-label={copy.title} onKeyDown={event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === "Home" ? "compose" : event.key === "End" ? "history" : composing ? "history" : "compose";
        setTab(next);
        (next === "compose" ? composeTab : historyTab).current?.focus();
      }}>
        <button ref={composeTab} type="button" role="tab" id={`${tabGroup}-compose-tab`}
          tabIndex={composing ? 0 : -1} aria-selected={composing} aria-controls={`${tabGroup}-compose`}
          onClick={() => setTab("compose")}>{copy.send}</button>
        <button ref={historyTab} type="button" role="tab" id={`${tabGroup}-history-tab`}
          tabIndex={composing ? -1 : 0} aria-selected={!composing} aria-controls={`${tabGroup}-history`}
          onClick={() => setTab("history")}>{copy.history}</button>
      </div>
      <div role="tabpanel" id={`${tabGroup}-compose`} aria-labelledby={`${tabGroup}-compose-tab`} hidden={!composing}>
      <form className={styles.form} onSubmit={send} onPaste={event => {
        const files = Array.from(event.clipboardData.files);
        if (files.length) {
          event.preventDefault();
          addFiles(files);
        }
      }}>
        <div className={styles.composer}>
          <textarea rows={4} aria-label={copy.description} placeholder={copy.description}
            value={description} maxLength={descriptionLimit} required disabled={busy}
            onChange={event => setDescription(event.currentTarget.value)} />
          {!!attachments.length && <ul className={styles.attachments}>
            {attachments.map((file, index) => (
              <li key={index} data-failed={index === failedFile}>
                <AttachmentPreview file={file} />
                <span title={file.name}>{file.name}</span>
                <IconAction disabled={busy} label={`${copy.remove} — ${file.name}`} onClick={() => {
                  setAttachments(files => files.filter((_, position) => position !== index));
                  setFailedFile(null);
                  setError(null);
                }}><X size={15} /></IconAction>
              </li>
            ))}
          </ul>}
          <div className={styles.toolbar}>
            {mic.status !== "idle" ? <>
              <IconAction label={speech.cancel} title={speech.cancel} onClick={mic.cancel}><X size={17} /></IconAction>
              {mic.analyser && <DictationWaveform analyser={mic.analyser} className={styles.waveform} />}
              <small role="status" className={styles.micStatus}>{speech[mic.status]}</small>
              <IconAction label={speech.stop} title={speech.stop} disabled={mic.status !== "recording"}
                onClick={() => void mic.toggle()}><Check size={17} /></IconAction>
            </> : <>
              <IconAction label={copy.attachments} title={copy.limits} aria-haspopup="menu" aria-expanded={!!pickerAnchor}
                disabled={busy || attachments.length >= 3} onClick={event => setPickerAnchor(event.currentTarget)}>
                <Paperclip size={17} />
              </IconAction>
              <div className={styles.actions}>
                <IconAction label={copy.dictate} title={copy.dictate} disabled={busy || !mic.supported}
                  onClick={() => { setDictationExhausted(false); void mic.toggle(); }}><Mic size={17} /></IconAction>
                <IconAction type="submit" className={styles.send} label={busy ? copy.sending : copy.send} title={copy.send}
                  disabled={busy || !description.trim()}><ArrowUp size={18} /></IconAction>
              </div>
            </>}
          </div>
        </div>
        {[filesInput, photosInput].map((input, index) => (
          <input key={index} ref={input} hidden type="file" multiple accept={index === 0 ? accept.join(",") : "image/*"} disabled={busy}
            onChange={event => {
              addFiles(Array.from(event.currentTarget.files ?? []));
              event.currentTarget.value = "";
            }} />
        ))}
        {pickerAnchor && <ActionMenu anchor={pickerAnchor} title={copy.attachments} language={language}
          notice={copy.limits} onClose={() => {
            setPickerAnchor(null);
            pickerAnchor.focus({ preventScroll: true });
          }}
          items={[
            { id: "files", label: copy.fromFiles, icon: <File size={17} />, onSelect: () => { filesInput.current?.click(); setPickerAnchor(null); } },
            { id: "photos", label: copy.fromPhotos, icon: <ImageIcon size={17} />, onSelect: () => { photosInput.current?.click(); setPickerAnchor(null); } },
          ]} />}
        {mic.issue && <small role="status">{speech[mic.issue]}</small>}
        {dictationExhausted && <small role="status">{speech.unavailable}</small>}
        <details className={styles.diagnostics}>
          <summary><Info size={16} /> {copy.data} <ChevronDown className={styles.disclosureArrow} size={14} /></summary>
          <p>{copy.account} {email}</p>
          <label>
            <input type="checkbox" checked={includeDiagnostics} disabled={busy}
              onChange={event => setIncludeDiagnostics(event.currentTarget.checked)} />
            {copy.diagnostics}
          </label>
          {includeDiagnostics && <p>{copy.deviceDetails}</p>}
        </details>
        {error && <p role="alert">{copy[error]}</p>}
        {receipt && <div className={styles.receipt} role="status">
          <CircleCheck size={20} aria-hidden="true" />
          <div>
            <strong>{copy.accepted}</strong>
            <p>{copy.receiptDetails}</p>
            <code>{receipt}</code>
          </div>
        </div>}
      </form>
      </div>
      <div role="tabpanel" id={`${tabGroup}-history`} aria-labelledby={`${tabGroup}-history-tab`} hidden={composing} tabIndex={0}>
        {!composing && visible && <SupportFeedbackHistory key={receipt} language={language} userId={userId} />}
      </div>
    </SettingsPanel>
  );
}
