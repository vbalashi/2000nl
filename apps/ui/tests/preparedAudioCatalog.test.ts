import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { preparedAudioAvailability, resolvePreparedDictionaryAudio } from "../lib/audio/preparedDictionaryAudio";

const hash = (v: string) => createHash("sha256").update(v).digest("hex");
let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "audio-catalog-"));
  vi.stubEnv("PREPARED_DICTIONARY_AUDIO_ROOT", root);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

function entry(dictionary_slug: string, language_code: string) {
  return { id: "fixture", headword: "chat", dictionary_slug, language_code,
    raw: { _source: { source_entry_key: "same-key" } } };
}

async function pack(dictionarySlug: string, language: string, ...locales: string[]) {
  const variants = await Promise.all(locales.map(async locale => {
    const directory = dictionarySlug + "-" + locale;
    const folder = path.join(root, directory);
    await fs.mkdir(folder);
    const manifest = JSON.stringify({
      schema: "prepared-dictionary-audio-v1", dictionarySlug,
      bindings: { "same-key": { assetPath: "test.mp3", sha256: hash(directory), textSha256: hash("chat") } },
    });
    await fs.writeFile(path.join(folder, "manifest.json"), manifest);
    await fs.writeFile(path.join(folder, "test.mp3"), directory);
    return { directory, locale, manifestSha256: hash(manifest) };
  }));
  return { dictionarySlug, language, defaultLocale: locales[0], variants };
}

async function publish(...dictionaries: Awaited<ReturnType<typeof pack>>[]) {
  await fs.writeFile(path.join(root, "manifest.json"), JSON.stringify({
    schema: "prepared-dictionary-audio-catalog-v1", dictionaries,
  }));
}

it("adds languages and dictionaries through data without crossing identical native keys or text", async () => {
  const english = await pack("one", "en", "en-GB", "en-US");
  await publish(english);
  const a = entry("one", "en"), b = entry("two", "fr"), c = entry("three", "fr");
  const before = await preparedAudioAvailability([a, b]);
  expect(before(a)).toBe(true);
  expect(before(b)).toBe(false);
  await publish(english, await pack("two", "fr", "fr-FR"), await pack("three", "fr", "fr-CA"));
  expect(before(b)).toBe(false);
  const after = await preparedAudioAvailability([a, b, c]);
  expect([a, b, c].map(after)).toEqual([true, true, true]);
  expect((await resolvePreparedDictionaryAudio(a, "chat"))?.audio.toString()).toBe("one-en-GB");
  expect((await resolvePreparedDictionaryAudio(a, "chat", "en-us"))?.audio.toString()).toBe("one-en-US");
  expect((await resolvePreparedDictionaryAudio(b, "chat"))?.audio.toString()).toBe("two-fr-FR");
  expect((await resolvePreparedDictionaryAudio(c, "chat"))?.audio.toString()).toBe("three-fr-CA");
  expect(await resolvePreparedDictionaryAudio(b, "chat", "fr-CA")).toBeNull();
  expect(await resolvePreparedDictionaryAudio(entry("other", "fr"), "chat")).toBeNull();
  expect(after(entry("two", "en"))).toBe(false);
  await expect(resolvePreparedDictionaryAudio(entry("two", "en"), "chat")).rejects.toThrow("identity");
});

it.each([["ja", "ja-JP"], ["sw", "sw-KE"], ["zh", "zh-Hant-TW"], ["pt", "pt-BR"]])(
  "accepts a new %s pack without a language allowlist", async (language, locale) => {
    await publish(await pack("sample", language, locale));
    const result = await resolvePreparedDictionaryAudio(entry("sample", language), "chat");
    expect(result?.audio.toString()).toBe("sample-" + locale);
  },
);

it("isolates changed child manifests and rejects a different child dictionary", async () => {
  const a = await pack("a", "fr", "fr-FR"), b = await pack("b", "en", "en-US");
  await publish(a, b);
  const first = entry("a", "fr"), second = entry("b", "en");
  await fs.appendFile(path.join(root, "a-fr-FR", "manifest.json"), " ");
  const available = await preparedAudioAvailability([first, second]);
  expect(available(first)).toBe(false);
  expect(available(second)).toBe(true);
  await expect(resolvePreparedDictionaryAudio(first, "chat")).rejects.toThrow("corrupt_audio_manifest");
  await publish({ ...b, dictionarySlug: "a" });
  await expect(resolvePreparedDictionaryAudio(entry("a", "en"), "chat")).rejects.toThrow("identity");
});

it("rejects ambiguous selections, wrong languages, invalid locales and path traversal", async () => {
  const row = await pack("example", "fr", "fr-FR");
  const variant = row.variants[0];
  const item = entry("example", "fr");
  for (const bad of [[row, row], [{ ...row, defaultLocale: "fr-CA" }],
    [{ ...row, language: "en" }], [{ ...row, variants: [variant, { ...variant, locale: "fr-fr" }] }],
    [{ ...row, variants: [{ ...variant, directory: "../escape" }] }],
    [{ ...row, language: "fr/../../" }]]) {
    await publish(...bad);
    await expect(resolvePreparedDictionaryAudio(item, "chat")).rejects.toThrow("invalid_audio_manifest");
    expect((await preparedAudioAvailability([item]))(item)).toBe(false);
  }
});

it("rejects symlinks to another pack or its assets even inside the catalog", async () => {
  const a = await pack("a", "fr", "fr"), b = await pack("b", "fr", "fr");
  await publish(a, b);
  const file = path.join(root, "a-fr", "test.mp3");
  await fs.unlink(file);
  await fs.symlink(path.join(root, "b-fr", "test.mp3"), file);
  await expect(resolvePreparedDictionaryAudio(entry("a", "fr"), "chat")).rejects.toThrow("invalid_audio_path");
  await fs.rename(path.join(root, "a-fr"), path.join(root, "other"));
  await fs.symlink(path.join(root, "other"), path.join(root, "a-fr"));
  await expect(resolvePreparedDictionaryAudio(entry("a", "fr"), "chat")).rejects.toThrow("invalid_audio_path");
});
