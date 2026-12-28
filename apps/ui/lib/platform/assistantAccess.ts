import { modelRequest } from "../providers/modelRequest";
import { canDiscussReading } from "./translationAccess";
import { isAudioFilmsWebClient } from "@/lib/connect/audioFilmsClient";
import { randomUUID } from "node:crypto";
import { getAuthenticatedSupabase, getPlatformServiceSupabase, jsonNoStore } from "./serverSupabase";
import { sandboxFulfillmentEnabled } from "@/lib/billing/paddleSandboxWebhook";
import { consumeAudioRateLimit } from "../audio/audioRateLimit";
import {
  allowanceOperationHeader,
  readAssistantAllowances,
  type AssistantAllowanceKind,
} from "./assistantAllowanceContract";

type Audience = "first_party" | "audiofilms" | "pontix";
async function authenticateAssistant(request: Request, audience: Audience = "first_party") {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (audience === "pontix") {
    if (!canDiscussReading(auth.principal)) return jsonNoStore({ error: "insufficient_scope" }, 403);
  } else if (audience === "audiofilms") {
    const {authKind, connectedClientId, scopes} = auth.principal;
    if (authKind !== "connected_client" || !isAudioFilmsWebClient(connectedClientId) ||
      !scopes.has("platform:read") || !scopes.has("platform:write")) return jsonNoStore({error:"insufficient_scope"},403);
  } else if (auth.principal.authKind !== "first_party") return jsonNoStore({ error: "first_party_required" }, 403);
  const service = getPlatformServiceSupabase();
  if (service instanceof Response) return service;
  return {
    auth,
    service: service.supabase,
    account: { p_user: auth.user.id, p_allow_sandbox: sandboxFulfillmentEnabled(process.env) },
  };
}

function accessUnavailable() {
  return jsonNoStore({ error: "assistant_access_unavailable" }, 503);
}

export async function readAssistantAccess(request: Request) {
  const caller = await authenticateAssistant(request);
  if (caller instanceof Response) return caller;
  const { data, error } = await caller.service.rpc("read_assistant_allowances_v1", caller.account);
  if (!error && data?.commercialEnabled === false) return { auth: caller.auth, allowances: null };
  const allowances = error ? null : readAssistantAllowances(data);
  return allowances ? { auth: caller.auth, allowances } : accessUnavailable();
}

const operationIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export async function withAssistantAllowance(
  request: Request,
  kind: AssistantAllowanceKind,
  work: (auth: Exclude<Awaited<ReturnType<typeof getAuthenticatedSupabase>>, Response>) => Promise<Response>,
) {
  return runWithAllowance(request, kind, work, "first_party");
}

export function withSelectionAllowance(request: Request, work: Parameters<typeof withAssistantAllowance>[2]) {
  return runWithAllowance(request, "ai_reply", work, "audiofilms");
}

export function withReaderAllowance(request: Request, work: Parameters<typeof withAssistantAllowance>[2]) {
  return runWithAllowance(request, "ai_reply", work, "pontix");
}

async function runWithAllowance(request: Request, kind: AssistantAllowanceKind,
  work: Parameters<typeof withAssistantAllowance>[2], audience: Audience) {
  const authenticated = await authenticateAssistant(request, audience);
  if (authenticated instanceof Response) return authenticated;
  const caller = authenticated;
  if (kind !== "ai_reply") return execute();
  const mode = audience === "first_party" ? "assistant" : audience === "pontix" ? "reader_discussion"
    : new URL(request.url).pathname.endsWith("/caption-discussion") ? "caption_discussion" : "clarify_selection";
  return modelRequest(caller.auth, mode, execute);

  async function execute() {
    const operationId = request.headers.get(allowanceOperationHeader) ?? randomUUID();
    if (!operationIdPattern.test(operationId)) return jsonNoStore({ error: "invalid_operation_id" }, 400);

    const rate = consumeAudioRateLimit("personal-assistant:" + caller.auth.user.id);
    if (!rate.allowed) return jsonNoStore({ error: "rate_limited", retryAfterMs: rate.retryAfterMs }, 429);

    const operation = { p_user: caller.auth.user.id, p_feature: kind, p_operation: operationId };
    const { data, error } = await caller.service.rpc("reserve_assistant_allowance_v1", {
      ...operation, p_allow_sandbox: caller.account.p_allow_sandbox,
    });
    if (error) return accessUnavailable();
    if (data?.decision === "duplicate") return jsonNoStore({ error: "assistant_operation_already_used" }, 409);
    if (data?.decision === "reserved" && data.commercialEnabled === false) {
      return request.signal.aborted ? jsonNoStore({ error: "assistant_operation_cancelled" }, 499) : work(caller.auth);
    }
    const allowances = readAssistantAllowances(data);
    if (!allowances) return accessUnavailable();
    if (data.decision === "exhausted") return jsonNoStore({ error: "assistant_allowance_exhausted", allowances }, 403);
    if (data.decision !== "reserved") return accessUnavailable();

    let response: Response | undefined;
    let success = false;
    try {
      if (!request.signal.aborted) response = await work(caller.auth);
      success = Boolean(response?.ok && !request.signal.aborted);
      if (success && response && kind === "ai_reply") {
        const reply = await response.clone().json().catch(() => null);
        success = typeof reply?.message === "string" && Boolean(reply.message.trim())
          && reply.outOfScope !== true && !request.signal.aborted;
      }
    } finally {
      const confirmed = await Promise.resolve(caller.service.rpc("settle_assistant_allowance_v1", {
        ...operation, p_success: success,
      })).then(result => !result.error && result.data === true, () => false);
      if (success && !confirmed) {
        response = jsonNoStore({ error: "assistant_operation_unconfirmed" }, 503);
      }
    }
    return response ?? jsonNoStore({ error: "assistant_operation_cancelled" }, 499);
  }
}
