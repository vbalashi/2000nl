import "server-only";
import { NextResponse } from "next/server";
import { adminErrorResponse, requireAdmin } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { isAdminMutationOrigin } from "@/lib/admin/learnerConfiguration";

export const dynamic = "force-dynamic";
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    if (!isAdminMutationOrigin(request)) return NextResponse.json({ error: "forbidden_origin" }, { status: 403 });
    const principal = await requireAdmin(request, "owner");
    const { id } = await context.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || !body.expected || !body.value) return NextResponse.json({ error: "invalid" }, { status: 400 });
    const { data, error } = await createAdminServiceClient().rpc("admin_update_dictionary_metadata_v1", {
      p_id: id, p_expected: body.expected, p_value: body.value, p_operator: principal.userId,
      p_request: principal.requestId, p_ip: principal.clientContext.clientIp, p_agent: principal.clientContext.userAgent,
    });
    if (error) throw new Error("Dictionary metadata update failed");
    if (data?.error) {
      const conflicts = ["conflict", "duplicate", "identity_in_use", "owner_required", "personal_dictionary_identity"];
      const status = data.error === "not_found" ? 404 : data.error === "forbidden" ? 403 : conflicts.includes(data.error) ? 409 : 400;
      return NextResponse.json(data, { status });
    }
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" } });
  } catch (error) { return adminErrorResponse(error); }
}
