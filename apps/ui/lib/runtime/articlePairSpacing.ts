import "server-only";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import bundledSpacing from "@/config/article-pair-spacing.json";

type ArticlePairSpacing = Readonly<typeof bundledSpacing>;
const maxBytes = 1024;
const readDeadlineMs = 50;

function isSpacing(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 16;
}

async function readOverride(filename: string): Promise<ArticlePairSpacing> {
  const file = await open(filename, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) return bundledSpacing;
    const bytes = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await file.read(bytes);
    if (bytesRead > maxBytes) return bundledSpacing;
    const value: unknown = JSON.parse(bytes.toString("utf8", 0, bytesRead));
    if (value === null || typeof value !== "object" || Object.keys(value).length !== 2 ||
        !("balanced" in value) || !isSpacing(value.balanced) ||
        !("airy" in value) || !isSpacing(value.airy)) return bundledSpacing;
    return { balanced: value.balanced, airy: value.airy };
  } finally {
    await file.close();
  }
}

export async function readArticlePairSpacing(
  filename = process.env.ARTICLE_PAIR_SPACING_PATH,
): Promise<ArticlePairSpacing> {
  if (!filename) return bundledSpacing;

  // Keep the optional local file from delaying the document on slow storage.
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      readOverride(filename),
      new Promise<ArticlePairSpacing>((resolve) => {
        deadline = setTimeout(() => resolve(bundledSpacing), readDeadlineMs);
      }),
    ]);
  } catch {
    return bundledSpacing;
  } finally {
    clearTimeout(deadline);
  }
}
