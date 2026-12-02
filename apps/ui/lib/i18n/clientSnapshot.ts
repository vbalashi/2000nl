import type {MessageCatalog} from "./catalogs.generated";
import {interfaceCatalogContract} from "./catalogContract.generated";
import {isCatalogIndex, type CatalogIndex} from "./catalogDelivery";
import {bundledInterfaceSnapshot, getInterfaceSnapshot, installInterfaceSnapshot, verifyInterfaceSnapshot} from "./runtime";
import {canonicalJson, catalogErrors, MAX_SNAPSHOT_BYTES} from "./snapshot-contract.mjs";

const storagePrefix = `2000nl:interface-locale:${interfaceCatalogContract}:`;
let index: CatalogIndex | null = null;
let loading: Promise<void> | undefined;
const pending = new Map<string, Promise<void>>();

function readStorage(key: string) {
  try {
    const raw = localStorage.getItem(key);
    return raw && raw.length <= MAX_SNAPSHOT_BYTES ? JSON.parse(raw) as unknown : null;
  } catch { return null; }
}

function cache(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Optional offline cache. */ }
}

async function readJson(params: Record<string, string>, immutable = false): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const url = "/api/interface-catalog?" + new URLSearchParams({contract: interfaceCatalogContract, ...params});
    const response = await fetch(url, {cache: immutable ? "default" : "no-store", signal: controller.signal});
    if (!response.ok || Number(response.headers.get("content-length")) > MAX_SNAPSHOT_BYTES) return null;
    const reader = response.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_SNAPSHOT_BYTES) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch { return null; } finally { clearTimeout(timer); }
}

async function digest(value: unknown): Promise<string | null> {
  try {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(value)));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  } catch { return null; }
}

async function validCatalog(value: unknown, hash: string): Promise<MessageCatalog | null> {
  if (!value || catalogErrors(bundledInterfaceSnapshot.catalogs.en, value).length) return null;
  return await digest(value) === hash ? value as MessageCatalog : null;
}

function cacheIndex(value: CatalogIndex, checksum: string) {
  cache(storagePrefix + "index", {value, checksum});
  try {
    const keys = Object.keys(localStorage).filter(key => key.startsWith("2000nl:interface-locale:"));
    const previous = [...new Set(keys.map(key => key.split(":")[2]))].filter(contract => contract !== value.contract).at(-1);
    for (const key of keys) {
      const [, , contract, code] = key.split(":");
      if (contract !== value.contract ? contract !== previous : code !== "index" && !Object.hasOwn(value.registry, code)) {
        localStorage.removeItem(key);
      }
    }
  } catch { /* Storage may be disabled or full. */ }
}

async function bundledLanguage(code: string): Promise<MessageCatalog | null> {
  if (!Object.hasOwn(bundledInterfaceSnapshot.registry, code)) return null;
  if (bundledInterfaceSnapshot.catalogs[code]) return bundledInterfaceSnapshot.catalogs[code];
  try {
    const entry = await import(/* webpackInclude: /locales[/\\][a-z]{2,3}\.json$/ */ `../../locales/${code}.json`);
    return entry.default as MessageCatalog;
  } catch { return null; }
}

async function loadLocale(code: string) {
  if (!Object.hasOwn(getInterfaceSnapshot().registry, code)) return;
  const expected = index?.hashes[code];
  let catalog: MessageCatalog | null = null;
  if (expected && index) {
    // The local English fallback often already matches the published revision.
    if (code === "en") catalog = await validCatalog(bundledInterfaceSnapshot.catalogs.en, expected);
    if (!catalog) catalog = await validCatalog(readStorage(storagePrefix + code), expected);
    if (!catalog) {
      catalog = await validCatalog(await readJson({revision: index.revision, locale: code}, true), expected);
      if (catalog) cache(storagePrefix + code, catalog);
    }
  }
  catalog ??= await bundledLanguage(code);
  if (catalog) {
    const active = getInterfaceSnapshot();
    installInterfaceSnapshot({...active, catalogs: {...active.catalogs, [code]: catalog}});
  }
}

function requestedLanguages() {
  let stored: string | null = null;
  try { stored = localStorage.getItem("onboarding_language"); } catch { /* Blocked storage. */ }
  const query = new URL(location.href).searchParams.get("language")?.toLowerCase().split(/[-_]/)[0];
  const browser = navigator.languages?.map(code => code.toLowerCase().split(/[-_]/)[0]) ?? [];
  const supported = (code: string | null | undefined): code is string =>
    !!code && Object.hasOwn(getInterfaceSnapshot().registry, code);
  const preferred = [stored, ...browser].find(supported);
  return [...new Set(["en", ...(preferred ? [preferred] : []), ...(supported(query) ? [query] : [])])];
}

export function initializeInterfaceSnapshot(): Promise<void> {
  loading ??= (async () => {
    const bootstrap = (window as Window & {__2000NL_INTERFACE_CATALOG__?: unknown}).__2000NL_INTERFACE_CATALOG__;
    let incoming = isCatalogIndex(bootstrap) ? bootstrap : await readJson({index: "1"});
    if (!isCatalogIndex(incoming)) {
      const cached = readStorage(storagePrefix + "index") as {value?: unknown; checksum?: string} | null;
      if (cached?.checksum && isCatalogIndex(cached.value) && await digest(cached.value) === cached.checksum) incoming = cached.value;
    }
    if (isCatalogIndex(incoming)) {
      index = incoming;
      installInterfaceSnapshot({...bundledInterfaceSnapshot, registry: index.registry, revision: index.revision,
        catalogs: {en: bundledInterfaceSnapshot.catalogs.en}});
      const checksum = await digest(index);
      if (checksum) cacheIndex(index, checksum);
    } else {
      // Existing installations may go offline on their first visit after upgrading.
      const legacy = await verifyInterfaceSnapshot(readStorage("2000nl:interface-catalog:" + interfaceCatalogContract)).catch(() => null);
      if (legacy) { installInterfaceSnapshot(legacy); return; }
    }
    await Promise.all(requestedLanguages().map(loadLocale));
  })();
  return loading;
}

/** The document keeps its verified revision while another language is loaded. */
export async function ensureInterfaceLanguage(code: string): Promise<void> {
  if (Object.hasOwn(getInterfaceSnapshot().catalogs, code)) return;
  await initializeInterfaceSnapshot();
  if (Object.hasOwn(getInterfaceSnapshot().catalogs, code)) return;
  let task = pending.get(code);
  if (!task) {
    task = loadLocale(code).finally(() => pending.delete(code));
    pending.set(code, task);
  }
  await task;
}
