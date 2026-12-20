import { formatMessage, getInterfaceCatalog } from "@/lib/i18n/catalog";
import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import type { InterfaceLanguage } from "@/lib/i18n/registry";
import type { WordGoal } from "./types";

export function useWordMapCopy(language?: InterfaceLanguage) {
  const activeLocale = useInterfaceLanguage();
  return getWordMapCopy(language ?? activeLocale);
}

export function getWordMapCopy(locale: InterfaceLanguage) {
  const catalog = getInterfaceCatalog(locale);
  const { map: copy, goals } = catalog.features.wordProgress;
  return {
    locale,
    catalog,
    goals,
    ...copy,
    goalLabel: (goal: string) => formatMessage(copy.goalLabel, { goal }),
    count: (n: number, total: number) => formatMessage(copy.count, { n, total }),
    collectionSession: (name: string) => formatMessage(copy.collectionSession, { name }),
    paused: (name: string) => formatMessage(copy.paused, { name }),
    score: ({ label, known, total }: WordGoal) => formatMessage(copy.score, { goal: label, known, total }),
    gain: (delta: number) => formatMessage(copy.gain, { change: (delta > 0 ? "+" : "−") + Math.abs(delta) }),
    returnTo: (personal: boolean, name: string) => formatMessage(personal ? copy.toPersonal : copy.toTopic, { name }),
  };
}
