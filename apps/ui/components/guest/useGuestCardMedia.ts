"use client";

import type { PlatformSenseCardEntryV2 } from "../../../../packages/shared/types/platformV2";
import { useEffect, useRef, useState } from "react";

type Translation = { word: string | null; definition: string | null; example: string | null };
type Result = { status: "unavailable" | "failed" } | { status: "ready"; translation: Translation };
type CardDetails = {
  partOfSpeech?: PlatformSenseCardEntryV2["partOfSpeech"];
  illustration?: PlatformSenseCardEntryV2["illustration"];
};
type TranslationRequest = { language: string };

export function useGuestCardMedia(slug: string, cardId: string) {
  const url = `/api/guest/${encodeURIComponent(slug)}/media?cardId=${encodeURIComponent(cardId)}`;
  const audio = useRef<HTMLAudioElement>();
  const [details, setDetails] = useState<{ url: string; card: CardDetails }>();
  const cardDetails = details?.url === url ? details.card : undefined;
  const [audioFailed, setAudioFailed] = useState(false);
  const [request, setRequest] = useState<TranslationRequest | null>(null);
  const [resolved, setResolved] = useState<{ request: TranslationRequest; result: Result }>();
  const result = request && resolved?.request === request ? resolved.result : undefined;

  useEffect(() => () => {
    const player = audio.current;
    audio.current = undefined;
    if (player) {
      player.onerror = null;
      player.pause();
      player.removeAttribute("src");
      player.load();
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const deadline = window.setTimeout(() => controller.abort(), 12_000);
    void (async () => {
      const response = await fetch(`${url}&kind=details`, { signal });
      if (!response.ok) return;
      const card: CardDetails = await response.json();
      if (!signal.aborted) setDetails({ url, card });
    })().catch(() => { /* An optional media read cannot block the card. */ })
      .finally(() => window.clearTimeout(deadline));
    return () => { window.clearTimeout(deadline); controller.abort(); };
  }, [url]);

  function playAudio() {
    setAudioFailed(false);
    const player = audio.current ?? new Audio(url);
    audio.current = player;
    player.onerror = () => { if (audio.current === player) setAudioFailed(true); };
    if (player.currentSrc || player.error) player.load();
    player.currentTime = 0;
    void player.play().catch(error => {
      if (audio.current === player && error?.name !== "AbortError") setAudioFailed(true);
    });
  }

  useEffect(() => {
    if (!request) return;
    const { language } = request;
    const controller = new AbortController();
    const deadline = window.setTimeout(() => controller.abort("deadline"), 12_000);
    void (async () => {
      let result: Result;
      try {
        const response = await fetch(`${url}&language=${encodeURIComponent(language)}`, { signal: controller.signal });
        if (response.status === 404) result = { status: "unavailable" };
        else {
          if (!response.ok) throw new Error("Guest translation request failed");
          const translation: Translation = await response.json();
          result = Object.values(translation).some(value => typeof value === "string" && value.trim())
            ? { status: "ready", translation }
            : { status: "unavailable" };
        }
      } catch {
        result = { status: "failed" };
      }
      window.clearTimeout(deadline);
      if (controller.signal.aborted && controller.signal.reason !== "deadline") return;
      setResolved({ request, result });
    })();
    return () => { window.clearTimeout(deadline); controller.abort(); };
  }, [request, url]);

  function showTranslation(language: string) {
    if (request?.language === language && result?.status !== "failed") return;
    const next = { language };
    setRequest(next);
  }

  return {
    illustration: cardDetails?.illustration,
    partOfSpeech: cardDetails?.partOfSpeech,
    playAudio, audioFailed, showTranslation,
    hideTranslation: () => setRequest(null),
    activeLanguage: request?.language,
    translation: result?.status === "ready" ? result.translation : undefined,
    translationStatus: request ? result?.status ?? "pending" : undefined,
  };
}
