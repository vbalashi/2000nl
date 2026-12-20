import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { WordEntry } from "@/components/words/types";
import { withWordMapArt } from "@/lib/training/wordMapArt";

it("returns a pinned illustration credit only with the matching authorized meaning", async () => {
  const root = await mkdtemp(join(tmpdir(), "word-map-credit-"));
  vi.stubEnv("WORD_MAP_ART_DIR", root);
  vi.stubEnv("DEPLOYMENT_ENV", "production");
  try {
    const dir = join(root, "word-map");
    await mkdir(dir);
    const id = "00000000-0000-4000-8000-000000000001";
    const stagingId = "00000000-0000-4000-8000-000000000002";
    const sourceUrl = "https://github.com/designfuchen/word-atlas/blob/0000000000000000000000000000000000000000/public/atlas/img/train.webp";
    const meaning: WordEntry = {
      id, word: "term", definition: "meaning", topics: [], direct: 0, reverse: 0,
    };
    await writeFile(join(dir, id + ".webp"), "RIFF0000WEBP");
    const credits = join(dir, "credits.json");
    const aliases = join(dir, "staging-bindings.json");
    await writeFile(aliases, JSON.stringify({ [stagingId]: id, [id]: stagingId }));
    const stagingMeaning = { ...meaning, id: stagingId };
    expect(await withWordMapArt(meaning, [])).toEqual(meaning);

    await writeFile(credits, JSON.stringify({ [id]: sourceUrl }));
    expect(await withWordMapArt(stagingMeaning, [])).toEqual(stagingMeaning);
    expect(await withWordMapArt(meaning, [])).toMatchObject({
      illustration: expect.stringMatching(/^data:image\/webp;base64,/),
      illustrationCredit: { sourceUrl },
    });

    vi.stubEnv("DEPLOYMENT_ENV", "staging");
    expect(await withWordMapArt(meaning, [])).toEqual(meaning);
    expect(await withWordMapArt(stagingMeaning, [])).toMatchObject({
      id: stagingId,
      illustrationCredit: { sourceUrl },
    });
    await rm(aliases);
    expect(await withWordMapArt(stagingMeaning, [])).toEqual(stagingMeaning);

    vi.stubEnv("DEPLOYMENT_ENV", "production");
    await writeFile(credits, JSON.stringify({ [id]: "https://example.com/image.webp" }));
    expect(await withWordMapArt(meaning, [])).toEqual(meaning);
    await writeFile(credits, JSON.stringify({ [id]: null }));
    expect(await withWordMapArt(meaning, [])).toHaveProperty("illustration");
    expect(await withWordMapArt(meaning, [])).not.toHaveProperty("illustrationCredit");
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { force: true, recursive: true });
  }
});
