/** @vitest-environment node */
import { beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/feedback/support/route";

const storage = vi.hoisted(() => ({
  upload: vi.fn(), remove: vi.fn(), rpc: vi.fn(), receipt: vi.fn(),
  account: vi.fn(), auth: vi.fn(), select: vi.fn(),
}));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getAuthenticatedSupabase: storage.auth,
  getPlatformServiceSupabase: () => ({
    supabase: {
      storage: { from: () => storage },
      from: () => ({ select: storage.select }),
      rpc: storage.rpc,
    },
  }),
  jsonNoStore: (data: unknown, status = 200) => Response.json(data, { status }),
}));
vi.mock("@/lib/audio/audioRateLimit", () => ({
  consumeAudioRateLimit: () => ({ allowed: true }),
}));

const id = "1b99dd2b-87d2-4e97-a65d-c56178b5c859";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlNa6IAAAAASUVORK5CYII=",
  "base64",
);

function attach(form: FormData, bytes = png) {
  form.append("file", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "screen.png");
}

function send(edit?: (form: FormData) => void) {
  const form = new FormData();
  form.set("id", id);
  form.set("description", " Problem in training ");
  edit?.(form);
  return POST(new Request("http://localhost/api/feedback/support", { method: "POST", body: form }));
}

beforeEach(() => {
  vi.resetAllMocks();
  storage.auth.mockResolvedValue({ principal: { userId: "verified-user", authKind: "first_party" } });
  storage.select.mockImplementation(() => ({ eq: () => ({ eq: storage.account }) }));
  storage.account.mockReturnValue({ maybeSingle: storage.receipt });
  storage.receipt.mockResolvedValue({ data: null, error: null });
  storage.rpc.mockResolvedValue({ data: id, error: null });
  storage.upload.mockResolvedValue({ error: null });
  storage.remove.mockResolvedValue({ error: null });
});

it("saves the verified account, attachment metadata and only allowlisted diagnostics", async () => {
  const response = await send(form => {
    form.set("diagnostics", JSON.stringify({ section: "training", browser: "Example", token: "private" }));
    form.set("user_id", "untrusted");
    attach(form);
  });
  expect(await response.json()).toEqual({ id });
  expect(storage.rpc).toHaveBeenCalledWith("submit_support_request_v1", {
    p_id: id, p_user: "verified-user", p_description: "Problem in training",
    p_diagnostics: { version: 1, section: "training", browser: "Example" },
    p_attachments: [expect.objectContaining({
      name: "screen.png", size: png.length, object_key: expect.stringMatching(new RegExp("^" + id + "/")),
    })],
  });
});

it("acknowledges a retry from the same account without uploading twice", async () => {
  storage.receipt.mockResolvedValue({ data: { id }, error: null });
  expect(await (await send(attach)).json()).toEqual({ id });
  expect(storage.account).toHaveBeenCalledWith("user_id", "verified-user");
  expect(storage.upload).not.toHaveBeenCalled();
});

it("rejects a disguised file before writing objects or rows", async () => {
  const response = await send(form => attach(form, Buffer.from("<script>")));
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_file", index: 0 });
  expect(storage.upload).not.toHaveBeenCalled();
  expect(storage.rpc).not.toHaveBeenCalled();
});

it("cleans up previously uploaded objects when another upload fails", async () => {
  storage.upload.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: "unavailable" } });
  const response = await send(form => { attach(form); attach(form); });
  expect(await response.json()).toEqual({ error: "upload_failed", index: 1 });
  expect(response.status).toBe(503);
  expect(storage.remove).toHaveBeenCalledWith([storage.upload.mock.calls[0][0]]);
  expect(storage.rpc).not.toHaveBeenCalled();
});

it("preserves files when the write response is lost and the receipt exists", async () => {
  storage.rpc.mockResolvedValue({ data: null, error: { message: "connection lost" } });
  storage.receipt.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: { id }, error: null });
  expect(await (await send(attach)).json()).toEqual({ id });
  expect(storage.remove).not.toHaveBeenCalled();
});

it("rejects connected clients before reading the form", async () => {
  storage.auth.mockResolvedValue({ principal: { userId: "connected", authKind: "connected_client" } });
  expect((await send()).status).toBe(403);
  expect(storage.rpc).not.toHaveBeenCalled();
});

it("lists only IDs and dates authorized by the server-verified account", async () => {
  const item = { id, created_at: "2026-11-30T12:00:00Z" };
  const query = {
    eq: vi.fn().mockReturnThis(),
    gt: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue({ data: [item], error: null }),
  };
  storage.select.mockReturnValue(query);
  const response = await GET(new Request("http://localhost/api/feedback/support?page=2&user_id=untrusted"));
  expect(await response.json()).toEqual({ items: [item], hasNext: false });
  expect(storage.select).toHaveBeenCalledWith("id,created_at");
  expect(query.eq).toHaveBeenCalledWith("user_id", "verified-user");
  expect(query.range).toHaveBeenCalledWith(25, 50);
});

it.each([true, false])("reads a receipt only within the account and retention window (found: %s)", async found => {
  const query = {
    eq: vi.fn().mockReturnThis(), gt: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: found ? { id } : null, error: null }),
  };
  storage.select.mockReturnValue(query);
  const response = await GET(new Request(`http://localhost/api/feedback/support?id=${id}&user_id=other`));
  expect(await response.json()).toEqual({ id: found ? id : null });
  expect(storage.select).toHaveBeenCalledWith("id");
  expect(query.eq).toHaveBeenCalledWith("user_id", "verified-user");
  expect(query.eq).toHaveBeenCalledWith("id", id);
  expect(query.gt).toHaveBeenCalledWith("expires_at", expect.any(String));
  expect(storage.rpc).not.toHaveBeenCalled();
});
