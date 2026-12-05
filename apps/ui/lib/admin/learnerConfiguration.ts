import "server-only";

import { NextResponse } from "next/server";
import type { AdminPrincipal } from "./adminAccess";
import { runtimeEnv } from "@/lib/runtime/publicConfig";

export const adminTargetId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const writeErrors = {
  invalid_request: 400,
  invalid_confirmation: 400,
  forbidden: 403,
  not_found: 404,
  stale_revision: 409,
  audience_unavailable: 409,
  group_key_conflict: 409,
  qa_account_ineligible: 409,
  qa_account_protected: 409,
} as const;

export function configurationResponse(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status, headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" },
  });
}

export function configurationRpcResponse(data: { error?: unknown } | null, error: unknown) {
  if (!error && data && !data.error) return configurationResponse(data);
  const code = data?.error;
  if (!error && typeof code === "string" && Object.hasOwn(writeErrors, code)) {
    return configurationResponse({ error: code }, writeErrors[code as keyof typeof writeErrors]);
  }
  return configurationResponse({ error: "unavailable" }, 503);
}

export function isAdminMutationOrigin(request: Request) {
  const site = runtimeEnv("ADMIN_SITE_URL") || runtimeEnv("NEXT_PUBLIC_SITE_URL");
  return request.headers.get("origin") === new URL(site || request.url).origin;
}

export function configurationActor(principal: AdminPrincipal) {
  return {
    p_operator: principal.userId, p_request: principal.requestId,
    p_ip: principal.clientContext.clientIp, p_agent: principal.clientContext.userAgent,
  };
}

function loopback(value: string | undefined) {
  if (!value) return false;
  const url = new URL(value);
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    && !url.username && !url.password;
}

export function qaRemovalEnabled(request: Request) {
  const environment = runtimeEnv("DEPLOYMENT_ENV");
  if (environment === "staging") return runtimeEnv("ADMIN_QA_ACCOUNT_REMOVAL_ENABLED") === "true";
  return (environment === "local" || (!environment && process.env.NODE_ENV === "development"))
    && loopback(request.url)
    && loopback(runtimeEnv("SUPABASE_URL") ?? runtimeEnv("NEXT_PUBLIC_SUPABASE_URL"));
}
