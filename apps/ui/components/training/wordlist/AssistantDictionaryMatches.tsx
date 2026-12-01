"use client";
import React, { useEffect, useRef, useState } from "react";
import { BookOpen } from "lucide-react";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import type { AssistantDictionaryMatch } from "@/lib/platform/personalCardAssistantContract";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { formatUiCount } from "@/lib/uiMessages";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { AssistantDestinationCard } from "./AssistantDestinationCard";
import s from "./personalCardAssistant.module.css";

type Props = {
  userId:string; locale:OnboardingLanguage; active:boolean; matches:AssistantDictionaryMatch[];
  onOpen:(match:AssistantDictionaryMatch)=>void;
};

export function AssistantDictionaryMatches({userId,locale,active,matches,onOpen}:Props) {
  const request = useRef<AbortController>();
  const [busy,setBusy] = useState(false);
  const [unavailable,setUnavailable] = useState<string[]>([]);
  const [error,setError] = useState<"missing"|"failed"|null>(null);
  const catalog=getInterfaceCatalog(locale), labels=catalog.features.personalAssistant;
  useEffect(()=>{
    setBusy(false);
    return ()=>{request.current?.abort();request.current=undefined;};
  },[userId,active]);
  async function open(match:AssistantDictionaryMatch) {
    if (!active || request.current) return;
    const controller=new AbortController();
    request.current=controller;setBusy(true);setError(null);
    try {
      const params=new URLSearchParams({languageCode:match.languageCode,id:match.id});
      const response=await fetch("/api/library/card-assistant/dictionary?"+params,{
        cache:"no-store",headers:await authenticatedJsonHeaders(userId),signal:controller.signal,
      });
      if (controller.signal.aborted) return;
      if ([401,403,404].includes(response.status)) {
        setUnavailable(current=>[...current,match.id]);setError("missing");return;
      }
      if (!response.ok) throw Error("dictionary_read_failed");
      const data=await response.json();
      if (data.id!==match.id || data.languageCode!==match.languageCode) throw Error("dictionary_selection_changed");
      if (!controller.signal.aborted) onOpen(match);
    } catch { if (!controller.signal.aborted) setError("failed"); }
    finally { if (request.current===controller) {request.current=undefined;setBusy(false);} }
  }
  return <div className={s.collectionMatches}>
    {matches.filter(match=>!unavailable.includes(match.id)).map((match,index)=>{
      const count=formatUiCount(locale,match.entryCount,catalog.features.libraryOrganization,"meaning");
      return <AssistantDestinationCard key={match.id} icon={BookOpen} title={match.name}
        action={[(matches.length>1 ? String(index+1) : ""),labels.dictionaryOpen,count].filter(Boolean).join(" · ")}
        disabled={busy || !active} onClick={()=>void open(match)}/>;
    })}
    {error && <p role="status">{error==="missing" ? labels.dictionaryUnavailable : catalog.ui.library.searchError}</p>}
  </div>;
}
