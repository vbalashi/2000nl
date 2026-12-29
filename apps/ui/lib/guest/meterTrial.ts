import type { GuestRegistration } from "@/lib/admission/contract";
import type { NextRequest } from "next/server";
import { getAuthenticatedSupabase, getPlatformServiceSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import catalog from "@/lib/languages/languageCatalog.json";
import { trialIdentity, validSlug } from "./trial";

export function guestTimezoneHint(request: NextRequest) {
  const timezone = request.headers.get("X-Guest-Timezone");
  // PostgreSQL checks the name against its IANA timezone catalog.
  return timezone && /^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/.test(timezone) ? timezone : null;
}

export async function meterGuestTrial(request: NextRequest): Promise<Response | GuestRegistration | undefined> {
  const identity = trialIdentity(request);
  if (!identity.existing) return;
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({ error: "first_party_required" }, 403);
  const service = getPlatformServiceSupabase();
  if (service instanceof Response) return service;
  const args = {
    p_digest: identity.digest,
    p_user: auth.principal.userId,
  };
  const timezone = guestTimezoneHint(request);
  const { data, error } = timezone
    ? await service.supabase.rpc("guest_meter_trial_v2", { ...args, p_timezone: timezone })
    : await service.supabase.rpc("guest_meter_trial", args);
  if (error || typeof data?.metered !== "boolean") return jsonNoStore({ error: "unavailable" }, 503);
  const slug = request.headers.get("X-Guest-Collection");
  const language = request.headers.get("X-Guest-Translation");
  if (data.metered && slug && validSlug.test(slug) && language && catalog.some(item => item.code === language)) {
    const transfer = await service.supabase.rpc("guest_adopt_translation", {
      p_digest: identity.digest, p_user: auth.principal.userId, p_slug: slug, p_language: language,
    });
    if (transfer.error || typeof transfer.data?.adopted !== "boolean") {
      return jsonNoStore({ error: "unavailable" }, 503);
    }
    if (transfer.data.adopted) return { translationAdopted: true };
  }

  // With no language choice, guest_adopt_translation cannot identify the
  // registration. This non-authoritative hint only chooses introductory UI.
  const opened = request.headers.get("X-Guest-Opened");
  const created = Date.parse(auth.user?.created_at ?? "");
  if (data.metered && opened && /^\d{13}$/.test(opened) && Number(opened) <= created &&
      Date.now() - Number(opened) <= 86_400_000) {
    return { translationAdopted: false };
  }
}
