import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { serverSupabaseConfig } from "@/lib/runtime/publicConfig";
import { admissionRequired } from "@/lib/admission/server";
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest) {
  const reply = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
  async function approved(data: object) {
    // Bind confirmed anonymous usage before the first account allowance read.
    // The optional decision to import learning history is a separate action.
    if (request.cookies?.has("nl_trial")) {
      try {
        const { meterGuestTrial } = await import("@/lib/guest/meterTrial");
        const result = await meterGuestTrial(request);
        if (result instanceof Response) return result;
        if (result) return reply({ ...data, guestRegistration: result });
      } catch {
        return reply({ error: "admission_unavailable" }, 503);
      }
    }
    return reply(data);
  }
  if (!admissionRequired()) return approved({ enabled: false, status: "approved", mode: "open" });
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: "unauthorized" }, 401);
  try {
    const config = serverSupabaseConfig();
    if (!config.url || !config.anonKey) throw new Error("Auth unavailable");
    const client = createClient(config.url, config.anonKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
    const { data: identity, error: authError } = await client.auth.getUser(token);
    if (authError || !identity.user) return reply({ error: "unauthorized" }, 401);
    const { data, error } = await client.rpc("admission_request");
    if (error || !data || data.enabled !== true) throw new Error("Admission gate unavailable");
    return data.status === "approved" ? approved(data) : reply(data);
  } catch { return reply({ error: "admission_unavailable" }, 503); }
}
