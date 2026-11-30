import "server-only";

import { adminErrorResponse, requireAdmin } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import {
  adminTargetId, configurationActor, configurationResponse, configurationRpcResponse, isAdminMutationOrigin, qaRemovalEnabled,
} from "@/lib/admin/learnerConfiguration";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    if (!isAdminMutationOrigin(request)) return configurationResponse({ error: "forbidden_origin" }, 403);
    const principal = await requireAdmin(request, "owner");
    if (!principal.permissions.includes("users.read") || !qaRemovalEnabled(request)) {
      return configurationResponse({ error: "forbidden" }, 403);
    }
    const { id } = await context.params;
    if (!adminTargetId.test(id)) return configurationResponse({ error: "not_found" }, 404);
    const body = await request.json().catch(() => null);
    if (typeof body?.confirmEmail !== "string" || !body.confirmEmail || body.confirmEmail.length > 320) {
      return configurationResponse({ error: "invalid_confirmation" }, 400);
    }
    const { data, error } = await createAdminServiceClient().rpc("admin_remove_qa_account_v1", {
      ...configurationActor(principal), p_user: id, p_confirm_email: body.confirmEmail,
    });
    return configurationRpcResponse(data, error);
  } catch (error) {
    return adminErrorResponse(error);
  }
}
