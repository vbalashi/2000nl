import {interfaceCatalogContract} from "./catalogContract.generated";
import type {InterfaceSnapshot} from "./runtime";
import {validRegistry} from "./snapshot-contract.mjs";

export type CatalogIndex = Pick<InterfaceSnapshot, "contract" | "revision" | "registry"> & {
  hashes: Record<string, string>;
};

export const validRevision = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export function isCatalogIndex(value: unknown): value is CatalogIndex {
  if (!value || typeof value !== "object") return false;
  const index = value as CatalogIndex;
  return index.contract === interfaceCatalogContract && validRevision(index.revision) &&
    validRegistry(index.registry) && !!index.hashes && typeof index.hashes === "object" &&
    Object.keys(index.hashes).length === Object.keys(index.registry).length &&
    Object.keys(index.registry).every(code => Object.hasOwn(index.hashes, code) && validRevision(index.hashes[code]));
}
