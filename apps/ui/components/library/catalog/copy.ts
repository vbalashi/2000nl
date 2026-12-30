import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import type { InterfaceLanguage } from "@/lib/i18n/registry";

// Stable source labels in curated metadata, independent of the installed UI languages.
const topicKeys = new Map<string, keyof ReturnType<typeof messages>>([
  ["Winkelen", "shopping"],
  ["Gezondheid", "health"],
  ["Werk", "work"],
  ["Wonen en huishouden", "home"],
  ["Overheid en samenleving", "publicServices"],
  ["Vervoer", "transport"],
  ["Eten en koken", "food"],
  ["Familie en relaties", "family"],
  ["Geld", "money"],
  ["Onderwijs", "education"],
  ["Contact en afspraken", "conversation"],
  ["Vrije tijd en natuur", "leisure"],
]);

const skillKeys = new Map<string, keyof ReturnType<typeof messages>>([
  ["Writing", "writing"],
  ["Reading", "reading"],
  ["Speaking", "speaking"],
  ["Listening", "listening"],
]);

function messages(locale: InterfaceLanguage) {
  return getInterfaceCatalog(locale).features.editorialCatalog;
}

export function catalogCopy(locale: InterfaceLanguage) {
  const local = messages(locale);
  return {
    ...local,
    skillLabel(skill: string) {
      const key = skillKeys.get(skill);
      return key ? local[key] : skill;
    },
    topicLabel(topic: string) {
      const key = topicKeys.get(topic);
      return key ? local[key] : topic;
    },
  };
}
