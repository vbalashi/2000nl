import { formatMessage, formatPluralMessage } from "@/lib/i18n/catalog";
import type { Language } from "./model";
import en from "./home.en.json";
import ru from "./home.ru.json";
import setsEn from "./packBrowser.en.json";
import setsRu from "./packBrowser.ru.json";

export function gamesCopy(language: Language) {
  const copy = language === "ru" ? ru : en;
  const sets = language === "ru" ? setsRu : setsEn;
  const message = (template: string) => (count: number) => formatMessage(template, {count});
  return {
    ...copy,
    cleared: message(copy.cleared),
    remaining: message(copy.remaining),
    questions: (n: number) => formatPluralMessage(language, n, sets.questions),
    fresh: (n: number) => formatPluralMessage(language, n, { ...copy.fresh, zero: copy.fresh.other, two: copy.fresh.other }),
    review: message(copy.review),
    seen: message(copy.seen),
    yesterday: message(copy.yesterday),
  };
}
