export function publicDestination(slug?: string | null) {
  return slug && /^[a-z0-9][a-z0-9-]{0,99}$/.test(slug) ? "/collections/" + slug : undefined;
}

export function collectionCallback(site: string, slug?: string) {
  return site + "/auth/callback" + (publicDestination(slug) ? "?collection=" + slug : "");
}

export function publicCatalogUrl(value: string | undefined) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.username || url.password) return;
    if (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
      return url.href;
    }
  } catch {
    return;
  }
}

export function finishCollectionEntry(slug: string) {
  if (window.location.pathname === publicDestination(slug)) {
    window.history.replaceState(window.history.state, "", "/");
  }
}
