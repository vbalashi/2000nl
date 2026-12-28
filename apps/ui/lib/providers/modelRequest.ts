import { getPlatformServiceSupabase, type AuthenticatedSupabase } from "../platform/serverSupabase";
import { measureModelRequest } from "./textUsage";
import type { Operation } from "./modelUsageStore";

function service() {
  const result = getPlatformServiceSupabase();
  return result instanceof Response ? null : result.supabase;
}

export function modelRequest<T extends Response>(
  auth: AuthenticatedSupabase, operation: Exclude<Operation, "dictionary_job">, work: () => Promise<T>,
) {
  return measureModelRequest(auth.principal, auth.user.id, operation, work, service);
}
