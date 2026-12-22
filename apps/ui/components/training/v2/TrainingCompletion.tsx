"use client";
import { defaultSessionLength } from "@/lib/preferences/sessionLength";
import { localizedSection, localizedField, getInterfaceCatalog } from "@/lib/i18n/catalog";

import React, { useEffect, useState } from "react";
import { authenticatedAccountRequest } from "@/lib/preferences/accountRequest";
import { settleStudyTime } from "@/lib/training/studyTime/delivery";
import { ArrowRight, Check, BookOpen, Play } from "lucide-react";
import type { TrainingSessionSize } from "@/lib/types";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { formatUiCount, getUiMessages } from "@/lib/uiMessages";
import styles from "./TrainingCompletion.module.css";
export type TrainingCompletionActions = { returnLabel?: string; restartStatus?: "loading" | "empty"; wordResult?: React.ReactNode; onRestart?: () => void; onEdit?: () => void; pending?: boolean; startFailed?: boolean; sessionSize?: TrainingSessionSize };
export function TrainingCompletion({ wordResult, returnLabel, restartStatus, interfaceLanguage, completedCount, onExit, onRestart, onEdit, pending=false, startFailed=false, activeMilliseconds, ownerId, sessionId, empty=false, emptyDetail, sessionSize=defaultSessionLength }: TrainingCompletionActions & { empty?:boolean; emptyDetail?:string; interfaceLanguage: OnboardingLanguage; completedCount: number; onExit: () => void; activeMilliseconds?: number | null; ownerId?: string; sessionId?: string | null }) {
 const {features} = getInterfaceCatalog(interfaceLanguage);
 const t = localizedSection("trainingCompletion")[interfaceLanguage];
 const [savedTime,setSavedTime] = useState<number | null>(null);
 useEffect(() => {
   let cancelled=false;
   setSavedTime(null);
   if (empty || !ownerId || !sessionId) return;
   // Run after card cleanup flushed its final attention interval. No recurring poll.
   const controller = new AbortController();
   const timer = window.setTimeout(async () => {
     if (!await settleStudyTime(ownerId,sessionId) || cancelled) return;
     try {
       const response=await authenticatedAccountRequest(`/api/training/study-time?session=${encodeURIComponent(sessionId)}`,ownerId,{signal:controller.signal});
       if (!response.ok) return;
       const result=await response.json();
       if (!cancelled && result.sessionId === sessionId && Number.isSafeInteger(result.activeMilliseconds) && result.activeMilliseconds >= 0) setSavedTime(result.activeMilliseconds);
     } catch { /* Unavailable time is omitted, never displayed as zero. */ }
   },0);
   const timeout=window.setTimeout(()=>controller.abort(),8000);
   return () => {cancelled=true;window.clearTimeout(timer);window.clearTimeout(timeout);controller.abort();};
 },[ownerId,sessionId,empty]);
 const emptyCopy=localizedField("trainingCompletion", "empty")[interfaceLanguage];
 const effectiveTime=activeMilliseconds ?? savedTime;
 const seconds=effectiveTime == null ? null : Math.floor(effectiveTime/1000);
 const duration = seconds === null ? "" : [
   seconds >= 60 ? Math.floor(seconds/60) + " " + t.min : "",
   seconds < 60 || seconds % 60 ? seconds % 60 + " " + t.sec : "",
 ].filter(Boolean).join(" ");
 return <section className={styles.panel} data-source-result={wordResult ? "" : undefined} data-testid="training-completion"><div className={styles.content}>
 <span className={styles.check} aria-hidden="true">{empty?<BookOpen size={36}/>:<Check size={36} />}</span>
 <h2 className={styles.title} role="status">{empty?emptyCopy.title:t.title}</h2>
 <p className={styles.summary}>{empty?(emptyDetail??emptyCopy.detail):<>{formatUiCount(interfaceLanguage, completedCount, getUiMessages(interfaceLanguage).statistics, "card")}{duration && " · " + duration}</>}</p>
 {!empty && wordResult}
 {onRestart && !empty && (restartStatus === "empty"
   ? <p className={styles.onSchedule}>{features.wordProgress.map.onSchedule}</p>
   : <button className={styles.primary} aria-busy={restartStatus === "loading"} disabled={pending || restartStatus === "loading"} onClick={onRestart}>
       {wordResult && <Play size={16} aria-hidden="true" />}
       {typeof sessionSize === "number" ? formatUiCount(interfaceLanguage, sessionSize, t, "next") : t.unlimited}
       {!wordResult && <ArrowRight size={20} className="rtl:-scale-x-100" aria-hidden="true" />}
     </button>)}
 {startFailed && !pending && !empty ? <p role="alert">{localizedField("trainingCompletion", "restartError")[interfaceLanguage]}</p> : null}
 {onEdit ? <button className={empty?styles.primary:styles.secondary} disabled={pending} onClick={onEdit}>{t.edit}{empty?<ArrowRight size={20} className="rtl:-scale-x-100" aria-hidden="true"/>:null}</button> : null}
 <button className={styles.home} disabled={pending} onClick={onExit}>{returnLabel ?? t.home}</button>
 </div></section>;
}
