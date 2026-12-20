export type Preview = {
  schema: 1;
  publication: "public";
  key: string;
  version: string;
  slug: string;
  listId: string;
  locale: "ru";
  language: string;
  title: string;
  subtitle: string;
  level: string;
  count: number;
};

const fields: ReadonlyArray<keyof Preview> = [
  "schema", "publication", "key", "version", "slug", "listId", "locale", "language", "title", "subtitle", "level", "count",
];

function token(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function label(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= 2048;
}

export function isPreview(value: unknown): value is Preview {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return Object.keys(item).length === fields.length && fields.every(field => Object.hasOwn(item, field)) &&
    item.schema === 1 && item.publication === "public" && item.locale === "ru" &&
    typeof item.language === "string" && /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(item.language) &&
    token(item.key) && token(item.slug) && token(item.version) &&
    typeof item.listId === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(item.listId) &&
    label(item.title) && label(item.subtitle) && label(item.level) &&
    typeof item.count === "number" && Number.isSafeInteger(item.count) && item.count > 0;
}

export function previewArtUrl({ slug, version }: Pick<Preview, "slug" | "version">) {
  return `/api/preview/art?${new URLSearchParams({ slug, v: version })}`;
}
