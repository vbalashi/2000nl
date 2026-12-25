import "server-only";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";

export type AccessPolicy = {
  commercialEnabled: boolean;
  guestsEnabled: boolean;
  dailyLimit: number | null;
  gameDailyLimit: number | null;
  version: number;
};

export function parseAccessPolicy(data: unknown): AccessPolicy {
  if (!data || typeof data !== "object") throw new Error("Missing access policy");
  const { commercialEnabled, guestsEnabled, dailyLimit, gameDailyLimit, version } = data as Partial<AccessPolicy>;
  if (typeof commercialEnabled !== "boolean" || typeof guestsEnabled !== "boolean"
    || typeof version !== "number" || !Number.isSafeInteger(version) || version < 1
    || ![dailyLimit, gameDailyLimit].every(n => n === null || (typeof n === "number" && Number.isSafeInteger(n) && n > 0))
    || dailyLimit === undefined || gameDailyLimit === undefined) {
    throw new Error("Invalid access policy");
  }
  return { commercialEnabled, guestsEnabled, dailyLimit, gameDailyLimit, version };
}

// The service client uses cache: no-store. Never memoize this across requests.
export async function getAccessPolicy(signal?: AbortSignal): Promise<AccessPolicy> {
  const request = createAdminServiceClient().rpc("get_access_policy");
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw new Error("Access policy unavailable");
  return parseAccessPolicy(data);
}
