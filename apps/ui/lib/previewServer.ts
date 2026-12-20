import { readFile } from "node:fs/promises";
import { isPreview, type Preview } from "./preview";

export async function readPreviews(): Promise<Preview[]> {
  const file = process.env.COLLECTION_CATALOG_FILE;
  if (!file) return [];
  try {
    const value: unknown = JSON.parse(await readFile(file, "utf8"));
    const items: unknown[] = Array.isArray(value) ? value : [value];
    if (!items.every(isPreview)) return [];
    for (const field of ["listId", "slug", "key"] as const) {
      if (new Set(items.map(item => item[field])).size !== items.length) return [];
    }
    return items;
  } catch {
    return [];
  }
}

export async function readPreview(slug: string | null, version: string | null) {
  if (!slug || !version) return null;
  return (await readPreviews()).find(item => item.slug === slug && item.version === version) ?? null;
}

export async function readCollectionPreviews() {
  const previews = await readPreviews();
  return previews.map(({ listId, title, level, count, slug, version, language, subtitle }) => ({
    listId, title, level, count, slug, version, language, subtitle,
  }));
}
