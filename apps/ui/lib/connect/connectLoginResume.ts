const storageKey = "connect.login.resume";
const maxAgeMs = 10 * 60 * 1000;
const authorizePath = "/connect/authorize";

const requestKeys = [
  "response_type", "client_id", "redirect_uri", "scope",
  "code_challenge", "code_challenge_method", "state",
] as const;

export function connectAuthorizePath(params: URLSearchParams): string | undefined {
  const request = new URLSearchParams();
  for (const key of requestKeys) {
    const values = params.getAll(key);
    if (values.length > 1) return;
    if (values.length === 1) request.set(key, values[0]);
  }
  if (request.get("response_type") !== "code"
    || !/^[a-zA-Z0-9_-]+$/.test(request.get("client_id") ?? "")
    || !request.get("redirect_uri")?.trim()
    || !request.get("scope")?.trim()
    || !request.get("code_challenge")?.trim()) return;

  return `${authorizePath}?${request}`;
}

export function saveConnectLoginResume(connectRequest?: string) {
  try {
    if (connectRequest) {
      window.sessionStorage.setItem(storageKey, JSON.stringify({
        query: connectRequest, expiresAt: Date.now() + maxAgeMs,
      }));
    } else {
      window.sessionStorage.removeItem(storageKey);
    }
  } catch {
    // Sign-in remains available when the browser blocks storage.
  }
}

export function takeConnectLoginResume(): string | undefined {
  try {
    const value = window.sessionStorage.getItem(storageKey);
    window.sessionStorage.removeItem(storageKey);
    if (!value) return;
    const record = JSON.parse(value);
    const now = Date.now();
    const prefix = authorizePath + "?";
    if (typeof record?.query !== "string" || !record.query.startsWith(prefix)
      || !Number.isFinite(record.expiresAt) || record.expiresAt <= now
      || record.expiresAt > now + maxAgeMs) return;

    return connectAuthorizePath(new URLSearchParams(record.query.slice(prefix.length)));
  } catch {
    return;
  }
}
