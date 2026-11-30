import sharp from "sharp";
import { consumeAudioRateLimit } from "@/lib/audio/audioRateLimit";
import { getAuthenticatedSupabase, getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";

const fileLimit = 10 * 1024 * 1024;
const bodyLimit = 3 * fileLimit + 64 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function readForm(request: Request) {
  const type = request.headers.get("content-type");
  if (!type?.startsWith("multipart/form-data;") || Number(request.headers.get("content-length")) > bodyLimit) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.length;
      if (bytes > bodyLimit) {
        await reader.cancel();
        return null;
      }
      chunks.push(next.value);
    }
    return await new Response(Buffer.concat(chunks), { headers: { "content-type": type } }).formData();
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function verifiedImageType(bytes: Buffer) {
  try {
    const meta = await sharp(bytes, { limitInputPixels: 40_000_000 }).metadata();
    if (!meta.width || !meta.height || meta.width * meta.height > 40_000_000 || (meta.pages ?? 1) > 1) return null;
    if (meta.format === "png" || meta.format === "jpeg" || meta.format === "webp") return "image/" + meta.format;
    return null;
  } catch {
    return null;
  }
}

function readDiagnostics(form: FormData) {
  const raw = form.get("diagnostics");
  if (typeof raw !== "string" || raw.length > 4096) return {};
  try {
    const value = JSON.parse(raw);
    const result: Record<string, unknown> = { version: 1 };
    for (const key of ["browser", "language", "timezone", "mode", "section", "interfaceLanguage", "appVersion", "appCommit"]) {
      if (typeof value?.[key] === "string") result[key] = value[key].slice(0, 220);
    }
    for (const key of ["windowWidth", "windowHeight", "screenWidth", "screenHeight", "scale"]) {
      if (typeof value?.[key] === "number" && Number.isFinite(value[key]) && value[key] >= 0 && value[key] <= 20000) result[key] = value[key];
    }
    if (typeof value?.online === "boolean") result.online = value.online;
    return result;
  } catch {
    return {};
  }
}

export async function POST(request: Request) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({ error: "first_party_required" }, 403);
  const user = auth.principal.userId;
  if (!consumeAudioRateLimit("support-feedback:" + user, 4).allowed) return jsonNoStore({ error: "rate_limited" }, 429);

  const form = await readForm(request);
  const id = form?.get("id");
  const description = form?.get("description");
  const files = form?.getAll("file") ?? [];
  if (!form || typeof id !== "string" || !uuid.test(id) ||
      typeof description !== "string" || !description.trim() || description.length > 5000 || files.length > 3) {
    return jsonNoStore({ error: "invalid_feedback" }, 400);
  }
  const service = getPlatformServiceSupabase();
  if (service instanceof Response) return service;
  const db = service.supabase;
  const findReceipt = () => db.from("support_requests").select("id").eq("id", id).eq("user_id", user).maybeSingle();
  const previous = await findReceipt();
  if (previous.error) return jsonNoStore({ error: "feedback_unavailable" }, 503);
  if (previous.data) return jsonNoStore({ id });

  const images = [];
  for (const [index, file] of files.entries()) {
    if (typeof file === "string" || file.size < 1 || file.size > fileLimit) return jsonNoStore({ error: "invalid_file", index }, 400);
    const bytes = Buffer.from(await file.arrayBuffer());
    const type = await verifiedImageType(bytes);
    if (!type || type !== file.type) return jsonNoStore({ error: "invalid_file", index }, 400);
    images.push({ bytes, type, name: file.name.slice(0, 180) });
  }

  const bucket = db.storage.from("support-attachments");
  const attachments = [];
  for (const [index, image] of images.entries()) {
    const attachmentId = crypto.randomUUID();
    const key = `${id}/${attachmentId}`;
    const { error } = await bucket.upload(key, image.bytes, { contentType: image.type, upsert: false });
    if (error) {
      if (attachments.length) await bucket.remove(attachments.map(file => file.object_key));
      return jsonNoStore({ error: "upload_failed", index }, 503);
    }
    attachments.push({ id: attachmentId, object_key: key, name: image.name, size: image.bytes.length });
  }
  const result = await db.rpc("submit_support_request_v1", {
    p_id: id, p_user: user, p_description: description.trim(),
    p_diagnostics: readDiagnostics(form), p_attachments: attachments,
  });
  if (result.data === id) return jsonNoStore({ id });
  // A transport failure can hide a committed transaction. Cleanup of those objects is deferred to reconciliation.
  if (!result.error && attachments.length) await bucket.remove(attachments.map(file => file.object_key));
  const receipt = await findReceipt();
  return receipt.data ? jsonNoStore({ id }) : jsonNoStore({ error: "feedback_unavailable" }, 503);
}

export async function GET(request: Request) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({ error: "first_party_required" }, 403);

  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  if (id !== null && !uuid.test(id)) return jsonNoStore({ error: "invalid_id" }, 400);
  const page = Number(params.get("page") ?? "1");
  if (!Number.isInteger(page) || page < 1 || page > 10000) return jsonNoStore({ error: "invalid_page" }, 400);

  const service = getPlatformServiceSupabase();
  if (service instanceof Response) return service;
  if (id !== null) {
    const { data, error } = await service.supabase.from("support_requests").select("id")
      .eq("user_id", auth.principal.userId).eq("id", id).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error) return jsonNoStore({ error: "feedback_unavailable" }, 503);
    return jsonNoStore({ id: data?.id ?? null });
  }
  const size = 25;
  const offset = (page - 1) * size;
  const { data, error } = await service.supabase.from("support_requests")
    .select("id,created_at")
    .eq("user_id", auth.principal.userId)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + size);
  if (error) return jsonNoStore({ error: "feedback_unavailable" }, 503);
  return jsonNoStore({ items: data.slice(0, size), hasNext: data.length > size });
}
