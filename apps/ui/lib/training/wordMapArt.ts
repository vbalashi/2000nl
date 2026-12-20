import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { WordEntry, WordPage, WordSummary } from "@/components/words/types";
import type { Preview } from "@/lib/preview";

function isContour(value: unknown): value is number[][] {
  return Array.isArray(value) && value.length > 0 && value.length <= 32 &&
    value.every(line => Array.isArray(line) && line.length >= 2 && line.length <= 96 && line.length % 2 === 0 &&
      line.every(n => Number.isInteger(n) && n >= 0 && n <= 100));
}

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ATLAS_SOURCE = /^https:\/\/github\.com\/designfuchen\/word-atlas\/blob\/[0-9a-f]{40}\/public\/atlas\/img\/[A-Za-z0-9_-]+\.webp$/;

async function readManifest(dir: string, file: string): Promise<Record<string, unknown> | null> {
  try {
    const json: unknown = JSON.parse(await readFile(join(dir, file), "utf8"));
    return json && typeof json === "object" && !Array.isArray(json) ? json as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function artworkId(id: string, aliases: Record<string, unknown> | null | undefined) {
  const match = aliases === undefined ? id : aliases?.[id];
  return typeof match === "string" && UUID.test(match) ? match : null;
}

function isCredit(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && ATLAS_SOURCE.test(value));
}

// External artwork is read only after the learner's meaning access check.
export async function withWordMapArt(result: WordEntry | WordPage | WordSummary, covers: Preview[]) {
  const root = process.env.WORD_MAP_ART_DIR;
  if (!root || !("word" in result || ("entries" in result && result.topic))) return result;
  const dir = join(root, "word-map");
  const [credits, aliases] = await Promise.all([
    readManifest(dir, "credits.json"),
    // The verified release sets DEPLOYMENT_ENV. The production mapping is the
    // authorized entry UUID itself and does not consult the staging aliases.
    process.env.DEPLOYMENT_ENV === "staging" ? readManifest(dir, "staging-bindings.json") : undefined,
  ]);

  if ("word" in result) {
    const id = artworkId(result.id, aliases);
    if (!id) return result;
    const sourceUrl = credits?.[id];
    if (!isCredit(sourceUrl)) return result;
    const file = join(dir, id + ".webp");
    const info = await stat(file).catch(() => null);
    if (!info?.isFile() || info.size > 98304) return result;
    const image = await readFile(file).catch(() => null);
    if (!image || image.length > 98304 || image.toString("ascii", 0, 4) !== "RIFF" ||
        image.toString("ascii", 8, 12) !== "WEBP") return result;
    return {
      ...result,
      illustration: "data:image/webp;base64," + image.toString("base64"),
      ...(sourceUrl ? { illustrationCredit: { sourceUrl } } : {}),
    };
  }
  if (!result.entries || !result.topic) return result;
  const cover = covers.find(c => c.listId === result.topic?.id);
  const [files, contours] = await Promise.all([
    readdir(dir).catch(() => []),
    cover && readManifest(dir, "contours.json"),
  ]);
  const contour = cover && contours?.[cover.key];
  const available = new Set(files);
  return {
    ...result,
    ...(isContour(contour) ? { contour } : {}),
    entries: result.entries.map(entry => {
      const id = artworkId(entry.id, aliases);
      return id && isCredit(credits?.[id]) && available.has(id + ".webp")
        ? { ...entry, hasIllustration: true } : entry;
    }),
  };
}
