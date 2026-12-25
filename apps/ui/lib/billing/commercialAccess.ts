import "server-only";

import { getAccessPolicy } from "@/lib/accessPolicyServer";

export async function commercialPolicyEnabled() {
  try {
    return (await getAccessPolicy()).commercialEnabled;
  } catch {
    return false;
  }
}
