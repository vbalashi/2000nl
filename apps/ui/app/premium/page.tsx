import { commercialPolicyEnabled } from "@/lib/billing/commercialAccess";
import { TermsGate } from "@/components/legal/ManagedTerms";
import { notFound } from "next/navigation";
import { InterfaceCatalogBoundary } from "@/components/system/InterfaceCatalogBoundary";
import { getRequestInterfaceSnapshot } from "@/lib/i18n/serverSnapshot";
import { readSandboxCatalog } from "@/lib/billing/sandboxCatalog";
import { readLiveCatalog } from "@/lib/billing/liveCatalog";
import { PremiumOffer } from "@/components/billing/PremiumOffer";

export const dynamic = "force-dynamic";

export default async function PremiumPage({ searchParams }: { searchParams: Promise<{ language?: string }> }) {
  if (!(await commercialPolicyEnabled())) notFound();
  const live = readLiveCatalog(process.env);
  if (!live && !readSandboxCatalog(process.env)) notFound();
  const [{ language }, snapshot] = await Promise.all([searchParams, getRequestInterfaceSnapshot()]);
  const locale = typeof language === "string" && Object.hasOwn(snapshot.registry, language) ? language : "en";
  return <InterfaceCatalogBoundary><TermsGate><PremiumOffer language={locale} checkoutMode={live?.sandbox ? undefined : live ? "live" : "sandbox"} entry="legacy" /></TermsGate></InterfaceCatalogBoundary>;
}
