import { formatMessage, formatPluralMessage, getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { Language } from "./model";
import en from "./home.en.json";
import ru from "./home.ru.json";
import setsEn from "./packBrowser.en.json";
import setsRu from "./packBrowser.ru.json";

// A shared estimate for Games and Stories until game-specific pace is available.
export function estimatedGameMinutes(questions: number) {
  return questions / 3;
}

export function gamesCopy(language: Language) {
  const copy = language === "ru" ? ru : en;
  const sets = language === "ru" ? setsRu : setsEn;
  const message = (template: string) => (count: number) => formatMessage(template, {count});
  return {
    ...copy,
    cleared: message(copy.cleared),
    remaining: message(copy.remaining),
    roundTime: (n: number) => {
      const time = getInterfaceCatalog(language).ui.statistics;
      const minutes = estimatedGameMinutes(n);
      return minutes < 1 ? time.lessThanMinute : "~" + formatMessage(time.minutes, {count: Math.ceil(minutes)});
    },
    questions: (n: number) => formatPluralMessage(language, n, sets.questions),
    fresh: (n: number) => formatPluralMessage(language, n, { ...copy.fresh, zero: copy.fresh.other, two: copy.fresh.other }),
    review: message(copy.review),
    seen: message(copy.seen),
    yesterday: message(copy.yesterday),
  };
}
