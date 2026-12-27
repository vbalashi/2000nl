import type { CollectionLabel } from "./labels/model";
import { copyUuid } from "@/lib/platform/independentEntryCopyContract";

// A link identifies a list, never a user, an access grant, or a command.
export function linkedCollectionId(url: URL) {
  const params = url.searchParams;
  const ids = params.getAll("collectionId");
  return url.pathname === "/" && params.getAll("destination").length === 1 &&
    params.get("destination") === "library" && ids.length === 1 && copyUuid(ids[0])
    ? ids[0].toLowerCase() : undefined;
}

const key = "library.collection.login";
const lifetime = 10 * 60_000;

// Keep private identifiers out of identity-provider callback URLs. A code
// entered in this tab does not need storage because it keeps the original URL.
export function rememberCollectionLogin(id?: string) {
  try {
    if (copyUuid(id)) {
      sessionStorage.setItem(key, JSON.stringify({id, expires: Date.now() + lifetime}));
    } else {
      sessionStorage.removeItem(key);
    }
  } catch {
    // A blocked tab store must not prevent login.
  }
}

export function takeCollectionLogin() {
  try {
    const raw = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    if (!raw) return;
    const value = JSON.parse(raw);
    const now = Date.now();
    if (copyUuid(value?.id) && Number.isFinite(value.expires) &&
      value.expires > now && value.expires <= now + lifetime) {
      return "/?destination=library&collectionId=" + value.id.toLowerCase();
    }
  } catch {
    // Ignore damaged or unavailable storage.
  }
}

// Assignment order varies between the local catalog and the sharing RPC.
// Only shorten a complete AudioFilms chain. Leave manual labels intact.
export function linkedVideoTrail(assigned: CollectionLabel[]) {
  if (assigned.length < 3) return;
  const labels = new Map(assigned.map(label => [label.id,label]));
  for (const leaf of assigned) {
    const channel = leaf.parent_id && labels.get(leaf.parent_id);
    const root = channel && channel.parent_id && labels.get(channel.parent_id);
    if (channel && root && root.parent_id === null && root.name === "YouTube" &&
      [root,channel,leaf].every(label => label.description === "AudioFilms")) {
      const parents = [root.name, channel.name];
      const other = assigned.filter(label => label !== root && label !== channel && label !== leaf);
      return {source:parents.join(" / "), preview:[...parents, ...other.map(label => label.name)]};
    }
  }
}
