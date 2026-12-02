import en from "@/locales/en.json";
import type {MessageCatalog} from "./catalogs.generated";

// The browser starts synchronously in English. Other locales are loaded on demand.
export const bundledCatalogs: Record<string, MessageCatalog> = {en};
