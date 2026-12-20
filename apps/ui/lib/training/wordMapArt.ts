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

// External artwork is read only after the learner's meaning access check.
export async function withWordMapArt(result: WordEntry | WordPage | WordSummary, covers: Preview[]) {
  const root = process.env.WORD_MAP_ART_DIR;
  if (!root) return result;
  const dir = join(root, "word-map");
  if ("word" in result) {
    if (!UUID.test(result.id)) return result;
    const file = join(dir, result.id + ".webp");
    const info = await stat(file).catch(() => null);
    if (!info?.isFile() || info.size > 98304) return result;
    const image = await readFile(file).catch(() => null);
    if (!image || image.length > 98304 || image.toString("ascii", 0, 4) !== "RIFF" ||
        image.toString("ascii", 8, 12) !== "WEBP") return result;
    return { ...result, illustration: "data:image/webp;base64," + image.toString("base64") };
  }
  if (!("entries" in result) || !result.entries || !result.topic) return result;
  const cover = covers.find(c => c.listId === result.topic?.id);
  const [files, contour] = await Promise.all([
    readdir(dir).catch(() => []),
    cover && readFile(join(dir, "contours.json"), "utf8")
      .then(raw => JSON.parse(raw)[cover.key] as unknown).catch(() => undefined),
  ]);
  const available = new Set(files);
  return {
    ...result,
    ...(isContour(contour) ? { contour } : {}),
    entries: result.entries.map(entry => available.has(entry.id + ".webp")
      ? { ...entry, hasIllustration: true } : entry),
  };
}
