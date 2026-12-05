import "server-only";

import { adminErrorResponse, requireAdmin } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import {
  configurationActor, configurationResponse, configurationRpcResponse, isAdminMutationOrigin,
} from "@/lib/admin/learnerConfiguration";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const principal = await requireAdmin(request, "owner");
    const { data, error } = await createAdminServiceClient().rpc("admin_read_learner_config_v1", configurationActor(principal));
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
    if (!body || !["registration", "training_question_reminder", "product_analytics"].includes(body.key)
      || typeof body.revision !== "string" || !/^[0-9a-f]{32}$/.test(body.revision)
      || !body.value || typeof body.value !== "object" || Array.isArray(body.value)
      || JSON.stringify(body.value).length > 82_000) {
      return configurationResponse({ error: "invalid_request" }, 400);
    }
    const { data, error } = await createAdminServiceClient().rpc("admin_save_learner_config_v1", {
      ...configurationActor(principal), p_key: body.key, p_revision: body.revision, p_value: body.value,
    });
    return configurationRpcResponse(data, error);
  } catch (error) {
    return adminErrorResponse(error);
  }
}
