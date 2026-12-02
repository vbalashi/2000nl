import 'server-only';
import {createHash} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {cache} from 'react';
import {bundledInterfaceSnapshot,parseInterfaceSnapshot,type InterfaceSnapshot} from './runtime';
import {canonicalJson,snapshotPayload,MAX_SNAPSHOT_BYTES} from './snapshot-contract.mjs';
import {validRevision, type CatalogIndex} from './catalogDelivery';
const revision=(snapshot:InterfaceSnapshot)=>createHash('sha256').update(canonicalJson(snapshotPayload(snapshot))).digest('hex');
const fallback={...bundledInterfaceSnapshot,revision:revision(bundledInterfaceSnapshot)};
/** A process keeps the last verified whole snapshot; readers never see partial locale updates. */
export function createInterfaceSnapshotReader(directory:()=>string|undefined, refreshMs=5000) {
  type State={location:string|undefined;current:InterfaceSnapshot;checkedAt:number;pending:Promise<InterfaceSnapshot>|null};
  let state:State={location:undefined,current:fallback,checkedAt:0,pending:null};
  return async ():Promise<InterfaceSnapshot>=>{
    const next=directory();
    if(state.location!==next)state={location:next,current:fallback,checkedAt:0,pending:null};
    if(!next)return fallback;
    const slot=state;
    if(slot.pending)return slot.pending;
    if(Date.now()-slot.checkedAt<refreshMs)return slot.current;
    slot.pending=(async()=>{
      const controller=new AbortController();
      let timer:ReturnType<typeof setTimeout>|undefined;
      try {
        const load=async()=>{
          const filename=path.join(next,`${fallback.contract}.json`);
          if((await stat(filename)).size>MAX_SNAPSHOT_BYTES)return null;
          const bytes=await readFile(filename,{signal:controller.signal});
          if(bytes.length>MAX_SNAPSHOT_BYTES)return null;
          const candidate=parseInterfaceSnapshot(JSON.parse(bytes.toString('utf8')));
          return candidate&&revision(candidate)===candidate.revision?candidate:null;
        };
        const candidate=await Promise.race([load(),new Promise<null>(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(null);},750);})]);
        if(candidate)slot.current=candidate;
      } catch { /* Keep the last verified revision; catalogs never block app startup. */ }
      finally {clearTimeout(timer);slot.checkedAt=Date.now();slot.pending=null;}
      return slot.current;
    })();
    return slot.pending;
  };
}
const readSnapshot=createInterfaceSnapshotReader(()=>process.env.INTERFACE_CATALOG_DIR);
// A document, its metadata and server-rendered routes use the same revision.
export const getRequestInterfaceSnapshot=typeof cache==='function'?cache(readSnapshot):readSnapshot;
export {readSnapshot as readInterfaceSnapshot};
const indexes = new WeakMap<InterfaceSnapshot, CatalogIndex>();
export function catalogIndex(snapshot: InterfaceSnapshot): CatalogIndex {
  let index = indexes.get(snapshot);
  if (!index) {
    const hashes = Object.fromEntries(Object.entries(snapshot.catalogs).map(([code, catalog]) => [
      code, createHash("sha256").update(canonicalJson(catalog)).digest("hex"),
    ]));
    index = {contract: snapshot.contract, revision: snapshot.revision, registry: snapshot.registry, hashes};
    indexes.set(snapshot, index);
  }
  return index;
}

// A running tab can switch languages after another revision is published.
export async function readCatalogRevision(id: string): Promise<InterfaceSnapshot | null> {
  if (!validRevision(id)) return null;
  const active = await readSnapshot();
  if (active.revision === id) return active;
  if (fallback.revision === id) return fallback;
  const directory = process.env.INTERFACE_CATALOG_DIR;
  if (!directory) return null;
  try {
    const name = path.join(directory, `${fallback.contract}.${id}.json`);
    if ((await stat(name)).size > MAX_SNAPSHOT_BYTES) return null;
    const bytes = await readFile(name, {signal: AbortSignal.timeout(750)});
    if (bytes.length > MAX_SNAPSHOT_BYTES) return null;
    const snapshot = parseInterfaceSnapshot(JSON.parse(bytes.toString("utf8")));
    return snapshot?.revision === id && revision(snapshot) === id ? snapshot : null;
  } catch { return null; }
}

export function interfaceSnapshotScript(snapshot:InterfaceSnapshot):string {
  const escaped=JSON.stringify(catalogIndex(snapshot)).replace(/[<>&\u2028\u2029]/g,char=>`\\u${char.charCodeAt(0).toString(16).padStart(4,'0')}`);
  return `window.__2000NL_INTERFACE_CATALOG__=${escaped};`;
}
