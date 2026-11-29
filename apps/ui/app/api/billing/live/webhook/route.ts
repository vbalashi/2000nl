import { getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { validPaddleSignature } from "@/lib/billing/paddleSandboxWebhook";
import { isRehearsalEvent, normalizePaddleLiveEvent, readLiveWebhookConfig } from "@/lib/billing/paddleLiveWebhook";

export const runtime = "nodejs";
const maxPayload = 128 * 1024;

async function readWebhookBody(request: Request): Promise<Uint8Array | null> {
  if (Number(request.headers.get("content-length")) > maxPayload) return null;
  const stream = request.body?.getReader();
  if (!stream) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await stream.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxPayload) {
        void stream.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, size);
  } catch {
    return null;
  } finally {
    stream.releaseLock();
  }
}

export async function POST(request: Request) {
  const config = readLiveWebhookConfig(process.env);
  if (!config) return jsonNoStore({ error: "live_webhook_disabled" }, 404);
  const raw = await readWebhookBody(request);
  if (!raw) return jsonNoStore({ error: "invalid_webhook_body" }, 400);
  if (!validPaddleSignature(config.secret, request.headers.get("paddle-signature"), raw)) {
    return jsonNoStore({ error: "invalid_webhook_signature" }, 401);
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    return jsonNoStore({ error: "invalid_webhook_body" }, 400);
  }
  if (config.sandbox && !isRehearsalEvent(body, config.prices)) return new Response(null, { status: 204 });
  const event = normalizePaddleLiveEvent(body, config.prices, config.sandbox);
  if (!event) {
    const eventType = body && typeof body === "object" && "event_type" in body ? body.event_type : null;
    const data = body && typeof body === "object" && "data" in body && body.data && typeof body.data === "object" ? body.data : null;
    // Pending and non-refund adjustments do not change paid access. An approved
    // refund with incomplete facts must instead be retried and investigated.
    if ((eventType === "adjustment.created" || eventType === "adjustment.updated") && data &&
      "action" in data && "status" in data && typeof data.action === "string" && typeof data.status === "string" &&
      (data.action !== "refund" || data.status !== "approved")) return new Response(null, { status: 204 });
    if (typeof eventType === "string" && ["transaction.completed", "subscription.created", "subscription.updated", "subscription.canceled", "adjustment.created", "adjustment.updated"].includes(eventType)) {
      return jsonNoStore({ error: "live_event_not_accepted" }, 422);
    }
    return new Response(null, { status: 204 });
  }

  const service = getPlatformServiceSupabase();
  if (service instanceof Response) return jsonNoStore({ error: "live_inbox_unavailable" }, 503);
  try {
    const { error } = await service.supabase.rpc("record_paddle_live_event", { p_event: event });
    if (error) return jsonNoStore({ error: "live_inbox_unavailable" }, 503);
  } catch {
    return jsonNoStore({ error: "live_inbox_unavailable" }, 503);
  }
  return new Response(null, { status: 204 });
}
