import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listPreparedPronunciations, preparedAudioAvailability, resolvePreparedDictionaryAudio } from "../lib/audio/preparedDictionaryAudio";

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

it("lists every matching recording including distinct pronunciations within one locale", async () => {
  const row = await pack("sample", "en", "en-AU", "en-GB", "en-US", "en-NZ", "en-CA");
  row.defaultLocale = "en-GB";
  const variant = { ...row.variants[4], locale: "en-GB", variant: "second" };
  row.variants[4] = variant;
  await publish(row);
  const item = entry("sample", "en");
  const files = vi.spyOn(fs, "readFile");
  try {
    expect(await listPreparedPronunciations(item, "chat")).toEqual([
      { id: "en-AU", locale: "en-AU", isDefault: false },
      { id: "en-GB", locale: "en-GB", isDefault: true },
      { id: "en-US", locale: "en-US", isDefault: false },
      { id: "en-NZ", locale: "en-NZ", isDefault: false },
      { id: "en-GB:second", locale: "en-GB", isDefault: false },
    ]);
    expect(files.mock.calls.some(([p]) => String(p).endsWith(".mp3"))).toBe(false);
  } finally {
    files.mockRestore();
  }
  expect((await resolvePreparedDictionaryAudio(item, "chat", "en-GB:second"))?.audio.toString()).toBe(variant.directory);
  expect((await resolvePreparedDictionaryAudio(item, "chat"))?.audio.toString()).toBe("sample-en-GB");
  expect(await listPreparedPronunciations(item, "changed")).toEqual([]);
  expect(await listPreparedPronunciations(entry("sample", "fr"), "chat")).toEqual([]);
  expect(await listPreparedPronunciations({...item,raw:{_source:{source_entry_key:"other"}}}, "chat")).toEqual([]);
});

it("keeps other options when the default file is absent and a sibling manifest is stale", async () => {
  const row = await pack("sample", "fr", "fr-FR", "fr-BE", "fr-CA");
  await publish(row);
  await fs.unlink(path.join(root, "sample-fr-FR", "test.mp3"));
  await fs.appendFile(path.join(root, "sample-fr-BE", "manifest.json"), " ");
  expect(await listPreparedPronunciations(entry("sample","fr"), "chat")).toEqual([
    { id: "fr-CA", locale: "fr-CA", isDefault: false },
  ]);
});

it("keeps legacy recordings selectable without guessing their locale", async () => {
  await pack("legacy", "fr", "fr-CA");
  vi.stubEnv("PREPARED_DICTIONARY_AUDIO_ROOT", path.join(root, "legacy-fr-CA"));
  const item = entry("legacy", "fr");
  expect(await listPreparedPronunciations(item, "chat")).toEqual([{id:"default",locale:null,isDefault:true}]);
  expect((await resolvePreparedDictionaryAudio(item, "chat", "default"))?.audio.toString()).toBe("legacy-fr-CA");
  expect(await resolvePreparedDictionaryAudio(item, "chat", "fr-FR")).toBeNull();
});
