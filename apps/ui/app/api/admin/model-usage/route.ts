import "server-only";

import { NextResponse } from "next/server";
import { adminErrorResponse, requireAdmin } from "@/lib/admin/adminAccess";
import { writeAdminAuditEvent } from "@/lib/admin/adminAuditRepository";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { projectUsage, usageFilters } from "@/lib/admin/modelUsageReport";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store", Vary: "Cookie, X-Admin-Account-Id" };
  try {
    const operator = await requireAdmin(request, "owner");
    const filters = usageFilters(request);
    if (!filters) return NextResponse.json({ error: "invalid_filter" }, { status: 400, headers });

    const { data, error } = await createAdminServiceClient().rpc("admin_model_usage_v1", filters)
      .abortSignal(AbortSignal.timeout(10000));
    if (error) throw error;
    const report = projectUsage(data, filters.p_account);
    await writeAdminAuditEvent({
      operatorUserId: operator.userId, requestId: operator.requestId, context: operator.clientContext,
      action: "user.activity.read", outcome: "success",
      targetType: filters.p_account ? "model_usage_account" : "model_usage_report",
      targetId: filters.p_account ?? String(filters.p_page),
    });
    return NextResponse.json(report, { headers });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
