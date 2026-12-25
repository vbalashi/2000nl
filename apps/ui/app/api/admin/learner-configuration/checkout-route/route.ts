import { adminErrorResponse, requireAdmin } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { configurationActor, configurationResponse, configurationRpcResponse, isAdminMutationOrigin } from "@/lib/admin/learnerConfiguration";
import { commercialPolicyEnabled } from "@/lib/billing/commercialAccess";
import { activeCheckoutWebsite } from "@/lib/billing/checkoutRouting";

export const dynamic = "force-dynamic";

async function changeRoute(request: Request, write: boolean) {
  try {
    if (write && !isAdminMutationOrigin(request)) return configurationResponse({ error: "forbidden_origin" }, 403);
    const principal = await requireAdmin(request, "owner");
    if (!(await commercialPolicyEnabled())) return configurationResponse({ error: "checkout_unavailable" }, 404);
    const website = activeCheckoutWebsite(process.env);
    const args = configurationActor(principal);

    if (write) {
      const body = await request.json().catch(() => null);
      if (!body || (body.route !== "app" && body.route !== "website") ||
        typeof body.revision !== "string" || !/^[0-9]{1,19}$/.test(body.revision)) {
        return configurationResponse({ error: "invalid_request" }, 400);
      }
      if (body.route === "website" && !website) return configurationResponse({ error: "website_unavailable" }, 409);
      Object.assign(args, { p_route: body.route, p_revision: body.revision });
    }

    const { data, error } = await createAdminServiceClient().rpc("admin_paddle_checkout_route_v1", args);
    return configurationRpcResponse(error || !data || data.error ? data : { ...data, websiteHost: website?.host ?? null }, error);
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export const GET = (request: Request) => changeRoute(request, false);
export const PUT = (request: Request) => changeRoute(request, true);
