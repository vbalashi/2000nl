"use client";
import { useBackLayer } from "@/components/navigation/useBackLayer";

import React, { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CircleCheck, ChevronDown, File as FileIcon, Image as ImageIcon, Info, Paperclip, X } from "lucide-react";
import { ActionButton } from "@/components/practice/ui/ActionButton";
import { ActionMenu } from "@/components/practice/ui/ActionMenu";
import { IconAction } from "@/components/practice/ui/IconAction";
import { DictationComposer } from "@/components/practice/ui/DictationComposer";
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

type SupportAttachment = { name: string; file: File | null };

async function copyAttachment(file: File): Promise<SupportAttachment> {
  try {
    const bytes = await new Promise<FileReader["result"]>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reader.onabort = () => reject(reader.error);
      reader.readAsArrayBuffer(file);
    });
    // Android picker files can become unreadable before the request is sent.
    if (bytes && typeof bytes !== "string" && bytes.byteLength === file.size) {
      return { name: file.name, file: new File([bytes], file.name, { type: file.type }) };
    }
  } catch {
    // Keep an unreadable selection visible so the learner can remove it and try again.
  }
  return { name: file.name, file: null };
}

type SupportSubmission = {
  id: string;
  description: string;
  attachments: SupportAttachment[];
  includeDiagnostics: boolean;
  body: FormData;
};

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

export function SupportFeedback({ language, userId, email, origin, visible, draft, onCancel, onDirtyChange }: {
  onDirtyChange?: (dirty: boolean) => void;
  draft?: { userId: string; text: string };
  onCancel?: () => void;
  language: OnboardingLanguage; userId: string; email: string; origin?: string; visible: boolean;
}) {
  const copy = getUiMessages(language).supportFeedback;
  const tabGroup = useId();
  const [tab, setTab] = useState<"compose" | "history">("compose");
  const composing = tab === "compose";
  const historyTab = useRef<HTMLButtonElement>(null);
  const composeTab = useRef<HTMLButtonElement>(null);
  useBackLayer(visible && !composing, () => {
    setTab("compose");
    composeTab.current?.focus();
  });
  const speech = getInterfaceCatalog(language).features.dictation;
  const [pickerAnchor, setPickerAnchor] = useState<HTMLButtonElement | null>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const photosInput = useRef<HTMLInputElement>(null);
  const [description, setDescription] = useState("");
  const [attachments, setAttachments] = useState<SupportAttachment[]>([]);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [receipt, setReceipt] = useState("");
  const [error, setError] = useState<"failed" | "fileFailed" | "limits" | "historyFailed" | null>(null);
  const [failedFile, setFailedFile] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [reading, setReading] = useState(false);
  const readingRef = useRef(false);
  const busy = sending || reading;
  const unreadable = attachments.some(attachment => attachment.file === null);
  const displayedError = error ?? (unreadable ? "fileFailed" : null);
  const controllerRef = useRef<AbortController | null>(null);
  const [pending, setPending] = useState<SupportSubmission | null>(null);
  const [previousReceipt, setPreviousReceipt] = useState<"received" | "unconfirmed" | null>(null);
  const dirty = Boolean(description.trim() || attachments.length || pending || busy);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  const lastDraft = useRef<typeof draft>();
  const [suggestion, setSuggestion] = useState("");
  useEffect(() => {
    if (!visible || !draft || draft.userId !== userId || draft === lastDraft.current) return;
    lastDraft.current = draft;
    setTab("compose");
    const text = draft.text.trim().slice(0, descriptionLimit);
    if (!description && !attachments.length && !pending && !busy) {
      setDescription(text);
      setSuggestion("");
      setReceipt("");
    } else {
      setSuggestion(text === description ? "" : text);
    }
  }, [visible, draft, userId, description, attachments.length, pending, busy]);
  const edited = pending && (
    pending.description !== description ||
    pending.includeDiagnostics !== includeDiagnostics ||
    pending.attachments.length !== attachments.length ||
    pending.attachments.some((file, index) => file !== attachments[index])
  );
  const checkPrevious = edited && !previousReceipt;
  const [dictationExhausted, setDictationExhausted] = useState(false);
  const mic = useAzureDictation(text => setDescription(value => [value, text].filter(Boolean).join(" ").slice(0, descriptionLimit)), () => setDictationExhausted(true), userId);
  const cancelDictation = mic.cancel;
  useEffect(() => {
    if (!visible) setTab("compose");
    if (!visible || !composing) {
      cancelDictation();
      setPickerAnchor(null);
    }
  }, [cancelDictation, composing, visible]);
  useEffect(() => () => controllerRef.current?.abort(), []);

  async function addFiles(files: File[]) {
    if (!files.length || controllerRef.current || readingRef.current) return;
    if (files.length + attachments.length > 3 || files.some(file => !accept.includes(file.type) || !file.size || file.size > 10 * 1024 * 1024)) {
      setError("limits");
      return;
    }
    readingRef.current = true;
    setReading(true);
    setError(null);
    setFailedFile(null);
    try {
      const copies = await Promise.all(files.map(copyAttachment));
      setAttachments(current => [...current, ...copies]);
    } finally {
      readingRef.current = false;
      setReading(false);
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!description.trim() || controllerRef.current || readingRef.current || unreadable || mic.status !== "idle") return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setSending(true);
    setError(null);
    setFailedFile(null);
    try {
      const headers = new Headers(await authenticatedJsonHeaders(userId));
      if (pending && checkPrevious) {
        // A missing row can still be in flight. Only an explicit new submission may follow this read.
        const response = await fetch(`/api/feedback/support?id=${pending.id}`, { headers, signal: controller.signal });
        if (!response.ok) throw new Error("Receipt lookup failed");
        const result = await response.json();
        if (result.id !== null && result.id !== pending.id) throw new Error("Unexpected receipt");
        setPreviousReceipt(result.id ? "received" : "unconfirmed");
        return;
      }

      let attempt = pending;
      if (!attempt || edited) {
        const id = crypto.randomUUID();
        const body = new FormData();
        body.set("id", id);
        body.set("description", description);
        if (includeDiagnostics) body.set("diagnostics", JSON.stringify(deviceData(language, origin)));
        for (const { file } of attachments) {
          if (file) body.append("file", file);
        }
        attempt = { id, description, includeDiagnostics, attachments, body };
      }
      setReceipt("");
      setPreviousReceipt(null);
      setPending(attempt);
      headers.delete("content-type");
      const response = await fetch("/api/feedback/support", { method: "POST", headers, body: attempt.body, signal: controller.signal });
      const data = await response.json();
      if (!response.ok || data.id !== attempt.id) {
        if (Number.isInteger(data.index) && data.index >= 0 && data.index < attachments.length) {
          // This response rejected the current upload before committing a request.
          if (attempt !== pending) setPending(null);
          setFailedFile(data.index);
          setError("fileFailed");
          return;
        }
        throw new Error("Submission failed");
      }
      setReceipt(attempt.id);
      setSuggestion("");
      setDescription("");
      setAttachments([]);
      setPending(null);
    } catch {
      if (!controller.signal.aborted) setError(checkPrevious ? "historyFailed" : "failed");
    } finally {
      controllerRef.current = null;
      if (!controller.signal.aborted) setSending(false);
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
          void addFiles(files);
        }
      }}>
        {draft?.userId === userId && <>
          <p>{copy.recipient}</p>
          {suggestion && <div>
            <p>{suggestion}</p>
            <ActionButton type="button" disabled={busy || [description, suggestion].filter(Boolean).join("\n\n").length > descriptionLimit}
              onClick={() => {
                setDescription(value => [value, suggestion].filter(Boolean).join("\n\n"));
                setSuggestion("");
              }}>{copy.addToDraft}</ActionButton>
          </div>}
          <ActionButton type="button" disabled={busy} onClick={onCancel}>{getInterfaceCatalog(language).features.libraryOrganization.cancel}</ActionButton>
        </>}
        <DictationComposer
          input={{
            className: styles.description,
            rows: 4,
            "aria-label": copy.description,
            placeholder: copy.description,
            value: description,
            maxLength: descriptionLimit,
            required: true,
            disabled: busy,
            onChange: event => setDescription(event.currentTarget.value),
          }}
          dictation={mic}
          speech={speech}
          recordLabel={copy.dictate}
          recordDisabled={busy || !mic.supported}
          onRecord={() => { setDictationExhausted(false); void mic.toggle(); }}
          leadingAction={
            <IconAction label={copy.attachments} title={copy.limits} aria-haspopup="menu" aria-expanded={!!pickerAnchor}
              disabled={busy || attachments.length >= 3} onClick={event => setPickerAnchor(event.currentTarget)}>
              <Paperclip size={17} aria-hidden="true" />
            </IconAction>
          }
          send={edited ? undefined : {
            label: sending ? copy.sending : copy.send,
            title: copy.send,
            disabled: busy || unreadable || !description.trim(),
          }}
        >
          {!!attachments.length && <ul className={styles.attachments}>
            {attachments.map(({ file, name }, index) => (
              <li key={index} data-failed={!file || index === failedFile}>
                {file && <AttachmentPreview file={file} />}
                <span title={name}>{name}</span>
                <IconAction disabled={busy} label={`${copy.remove} — ${name}`} onClick={() => {
                  setAttachments(files => files.filter((_, position) => position !== index));
                  setFailedFile(null);
                  setError(null);
                }}><X size={15} /></IconAction>
              </li>
            ))}
          </ul>}
        </DictationComposer>
        {[filesInput, photosInput].map((input, index) => (
          <input key={index} ref={input} hidden type="file" multiple accept={index === 0 ? accept.join(",") : "image/*"} disabled={busy}
            onChange={event => {
              void addFiles(Array.from(event.currentTarget.files ?? []));
              event.currentTarget.value = "";
            }} />
        ))}
        {pickerAnchor && <ActionMenu anchor={pickerAnchor} title={copy.attachments} language={language}
          notice={copy.limits} onClose={() => {
            setPickerAnchor(null);
            pickerAnchor.focus({ preventScroll: true });
          }}
          items={[
            { id: "files", label: copy.fromFiles, icon: <FileIcon size={17} />, onSelect: () => { filesInput.current?.click(); setPickerAnchor(null); } },
            { id: "photos", label: copy.fromPhotos, icon: <ImageIcon size={17} />, onSelect: () => { photosInput.current?.click(); setPickerAnchor(null); } },
          ]} />}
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
        {edited && <div className={styles.receipt}>
          <div>
            <p role="status">{previousReceipt === "received" ? copy.previousReceived : previousReceipt === "unconfirmed"
              ? copy.previousUnconfirmed : copy.checkEdited}</p>
            <code>{pending.id}</code>
            <div><ActionButton type="submit" disabled={busy || unreadable || !description.trim() || mic.status !== "idle"}>
              {previousReceipt ? copy.sendSeparate : copy.checkReceipt}
            </ActionButton></div>
          </div>
        </div>}
        {displayedError && <p role="alert">{copy[displayedError]}</p>}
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
