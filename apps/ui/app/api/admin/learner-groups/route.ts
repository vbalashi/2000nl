import "server-only";

import { adminErrorResponse, requireAdmin } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import {
  adminTargetId, configurationResponse, configurationRpcResponse, isAdminMutationOrigin,
} from "@/lib/admin/learnerConfiguration";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const principal = await requireAdmin(request, "owner");
    const { data, error } = await createAdminServiceClient().rpc("admin_read_learner_groups_v1", {
      p_operator: principal.userId,
    });
    return configurationRpcResponse(data, error);
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    if (!isAdminMutationOrigin(request)) return configurationResponse({ error: "forbidden_origin" }, 403);

    const principal = await requireAdmin(request, "owner");
    const body = await request.json().catch(() => null);
    const value = body?.value;
    const creating = body?.groupId === null && body?.revision === null;
    const updating = typeof body?.groupId === "string" && adminTargetId.test(body.groupId)
      && typeof body.revision === "string" && /^[0-9a-f]{32}$/.test(body.revision);

    if ((!creating && !updating) || !value || typeof value !== "object" || Array.isArray(value)
      || typeof value.key !== "string" || value.key.length > (creating ? 63 : 64)
      || typeof value.name !== "string" || value.name.length > 120 || !value.name.trim()
      || (value.description !== null && (typeof value.description !== "string" || value.description.length > 500))
      || typeof value.assignOnRegistration !== "boolean" || typeof value.assignOnInvitation !== "boolean"
      || typeof value.grantsPremium !== "boolean" || Object.keys(value).length !== 6) {
      return configurationResponse({ error: "invalid_request" }, 400);
    }

    const { data, error } = await createAdminServiceClient().rpc("admin_save_learner_group_v1", {
      p_operator: principal.userId, p_request: principal.requestId,
      p_group: body.groupId, p_revision: body.revision, p_value: value,
    });
    return configurationRpcResponse(data, error);
  } catch (error) {
    return adminErrorResponse(error);
  }
}
