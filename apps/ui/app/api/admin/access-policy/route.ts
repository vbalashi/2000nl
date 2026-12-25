import "server-only";
import { getAccessPolicy, parseAccessPolicy } from "@/lib/accessPolicyServer";
import { adminErrorResponse, requireAdmin } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { configurationResponse, isAdminMutationOrigin } from "@/lib/admin/learnerConfiguration";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdmin(request, "owner");
    return configurationResponse(await getAccessPolicy());
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    if (!isAdminMutationOrigin(request)) return configurationResponse({ error: "forbidden_origin" }, 403);
    const principal = await requireAdmin(request, "owner");
    const body = await request.json().catch(() => null);
    const { patch, reason } = body ?? {};
    // Enabling commercial operation is an installation decision, outside this live control.
    if (!patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length
      || Object.keys(patch).some(key => key !== "guestsEnabled" && key !== "dailyLimit" && key !== "gameDailyLimit")
      || ("guestsEnabled" in patch && typeof patch.guestsEnabled !== "boolean")
      || ["dailyLimit", "gameDailyLimit"].some(key => key in patch && patch[key] !== null &&
        (!Number.isInteger(patch[key]) || patch[key] < 1 || patch[key] > 2147483647))
      || typeof reason !== "string" || !reason.trim() || reason.length > 500) {
      return configurationResponse({ error: "invalid_request" }, 400);
    }
    const { data, error } = await createAdminServiceClient().rpc("set_access_policy", {
      p_actor: principal.userId, p_patch: patch, p_reason: reason.trim(),
    });
    if (error) return configurationResponse({ error: "unavailable" }, 503);
    return configurationResponse(parseAccessPolicy(data));
  } catch (error) {
    return adminErrorResponse(error);
  }
}
