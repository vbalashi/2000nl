import { notFound } from "next/navigation";
import { activeCheckoutWebsite } from "@/lib/billing/checkoutRouting";
import { liveFulfillmentEnabled } from "@/lib/billing/paddleLiveWebhook";
import { sandboxFulfillmentEnabled } from "@/lib/billing/paddleSandboxWebhook";
import { WebsiteCheckoutReturn } from "./WebsiteCheckoutReturn";

export const dynamic = "force-dynamic";

export default function Page() {
  const website = activeCheckoutWebsite(process.env);
  if (!website) notFound();
  return <WebsiteCheckoutReturn checkoutOrigin={website.origin} production={process.env.DEPLOYMENT_ENV === "production"}
    sandboxFulfillment={sandboxFulfillmentEnabled(process.env)} liveFulfillment={liveFulfillmentEnabled(process.env)} />;
}
