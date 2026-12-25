import {afterEach, beforeEach, expect, test, vi} from "vitest";
import {createHash, webcrypto} from "node:crypto";
import {canonicalJson, snapshotPayload} from "@/lib/i18n/snapshot-contract.mjs";
import {bundledInterfaceSnapshot} from "@/lib/i18n/runtime";
import type {CatalogIndex} from "@/lib/i18n/catalogDelivery";

const hash = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");
function fixture(label: string) {
  const snapshot = structuredClone(bundledInterfaceSnapshot);
  snapshot.registry.sv = {name: "Svenska", direction: "ltr"};
  snapshot.catalogs.sv = structuredClone(snapshot.catalogs.en);
  snapshot.catalogs.sv.ui.navigation.library = label;
  snapshot.revision = hash(snapshotPayload(snapshot));
  const index: CatalogIndex = {contract: snapshot.contract, revision: snapshot.revision, registry: snapshot.registry,
    hashes: Object.fromEntries(Object.entries(snapshot.catalogs).map(([code, value]) => [code, hash(value)]))};
  return {snapshot, index};
}
const bootstrap = (value: unknown) => { (window as Window & {__2000NL_INTERFACE_CATALOG__?: unknown}).__2000NL_INTERFACE_CATALOG__ = value; };
const cacheKey = "2000nl:interface-locale:" + bundledInterfaceSnapshot.contract + ":";
beforeEach(() => {
  vi.resetModules(); localStorage.clear(); bootstrap(undefined);
  vi.stubGlobal("crypto", webcrypto);
});
afterEach(() => { bootstrap(undefined); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test("only the chosen locale is fetched and verified; subsequent switches keep the document revision", async () => {
  const {snapshot, index} = fixture("Bibliotek");
  bootstrap(index); localStorage.setItem("onboarding_language", "sv");
  const fetch = vi.fn(async (url: string) => {
    const params = new URL(url, location.href).searchParams;
    expect(params.get("revision")).toBe(snapshot.revision);
    return Response.json(snapshot.catalogs[params.get("locale")!]);
  });
  vi.stubGlobal("fetch", fetch);
  const {initializeInterfaceSnapshot, ensureInterfaceLanguage} = await import("@/lib/i18n/clientSnapshot");
  await initializeInterfaceSnapshot();
  const {getInterfaceCatalog, localizedSection} = await import("@/lib/i18n/catalog");
  expect(getInterfaceCatalog("sv").ui.navigation.library).toBe("Bibliotek");
  expect(fetch.mock.calls.map(([url]) => new URL(url, location.href).searchParams.get("locale"))).toEqual(["sv"]);
  bootstrap(fixture("Later").index);
  await Promise.all([ensureInterfaceLanguage("ar"), ensureInterfaceLanguage("ar")]);
  expect(fetch.mock.calls.length).toBe(2);
  expect(localizedSection("releases").ar.about).toBe(snapshot.catalogs.ar.features.releases.about);
  expect((await import("@/lib/i18n/registry")).interfaceDirection("ar")).toBe("rtl");
});

test("cold offline reload restores the selected language from the verified locale cache", async () => {
  const {snapshot, index} = fixture("Cached");
  localStorage.setItem("onboarding_language", "sv");
  localStorage.setItem(cacheKey + "index", JSON.stringify({value: index, checksum: hash(index)}));
  localStorage.setItem(cacheKey + "sv", JSON.stringify(snapshot.catalogs.sv));
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  await (await import("@/lib/i18n/clientSnapshot")).initializeInterfaceSnapshot();
  expect((await import("@/lib/i18n/catalog")).getInterfaceCatalog("sv").ui.navigation.library).toBe("Cached");
});

test("a rollback selects the published text and rejects newer cached text", async () => {
  const old = fixture("Old"), newer = fixture("New");
  localStorage.setItem("onboarding_language", "sv");
  localStorage.setItem(cacheKey + "sv", JSON.stringify(newer.snapshot.catalogs.sv));
  bootstrap(old.index);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(old.snapshot.catalogs.sv)));
  await (await import("@/lib/i18n/clientSnapshot")).initializeInterfaceSnapshot();
  expect((await import("@/lib/i18n/catalog")).getInterfaceCatalog("sv").ui.navigation.library).toBe("Old");
});

test("corrupt payloads or unavailable cache preserve the English fallback", async () => {
  const {index} = fixture("Library from publication");
  localStorage.setItem("onboarding_language", "sv");
  bootstrap(index);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(fixture("Wrong").snapshot.catalogs.sv)));
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {throw Error("blocked");});
  await (await import("@/lib/i18n/clientSnapshot")).initializeInterfaceSnapshot();
  expect((await import("@/lib/i18n/catalog")).getInterfaceCatalog("sv").ui.navigation.library)
    .toBe(bundledInterfaceSnapshot.catalogs.en.ui.navigation.library);
});
