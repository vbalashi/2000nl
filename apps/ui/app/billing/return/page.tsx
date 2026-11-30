import { notFound } from "next/navigation";
import { readSandboxWebsiteCheckoutUrl } from "@/lib/billing/sandboxWebsiteCheckout";
import { sandboxFulfillmentEnabled } from "@/lib/billing/paddleSandboxWebhook";
import { SandboxCheckoutReturn } from "./SandboxCheckoutReturn";

export const dynamic = "force-dynamic";

export default function Page() {
  const website = readSandboxWebsiteCheckoutUrl(process.env);
  if (!website) notFound();
  return <SandboxCheckoutReturn checkoutHost={website.host} fulfillment={sandboxFulfillmentEnabled(process.env)} />;
}
