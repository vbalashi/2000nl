import { notFound } from "next/navigation";
import { commercialPolicyEnabled } from "@/lib/billing/commercialAccess";
import Link from "next/link";
import { getRequestInterfaceSnapshot } from "@/lib/i18n/serverSnapshot";
import { readLiveCatalog } from "@/lib/billing/liveCatalog";
import { readLiveTransactionConfig } from "@/lib/billing/liveTransactions";
import { readLiveWebhookConfig } from "@/lib/billing/paddleLiveWebhook";
import { managedTermsEnabled, publicLegalEnabled } from "@/lib/legal/managedTerms";
import { termsPath, privacyPath } from "@/lib/legal/serviceTerms";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import s from "./pricing.module.css";

export const dynamic = "force-dynamic";

export default async function PricingPage({ searchParams }: { searchParams: Promise<{ language?: string }> }) {
  if (!(await commercialPolicyEnabled())) notFound();
  const [{ language }, snapshot] = await Promise.all([searchParams, getRequestInterfaceSnapshot()]);
  const locale = typeof language === "string" && Object.hasOwn(snapshot.registry, language) ? language : "en";
  const copy = snapshot.catalogs[locale].ui.settings.premiumOffer;
  const legal = snapshot.catalogs[locale].features.serviceTerms;
  const available = Boolean(process.env.DEPLOYMENT_ENV === "production" && managedTermsEnabled() && readLiveCatalog(process.env) && readLiveTransactionConfig(process.env) && readLiveWebhookConfig(process.env));
  return <main className={`${theme.theme} ${s.page}`} data-colour-mode="app" lang={locale}>
    <div className={s.content}>
      <Link href="/">2000nl</Link>
      <h1>{copy.publicPricingTitle}</h1>
      <p>{copy.publicPricingIntro}</p>
      <p>{copy.benefits}</p>
      <div className={s.plans}>
        <section><h2>{copy.month}</h2><p>{copy.publicMonthlyPrice}</p><p>{copy.monthlyTerms}</p></section>
        <section><h2>{copy.year}</h2><p>{copy.publicAnnualPrice}</p><p>{copy.yearlyTerms}</p></section>
      </div>
      <p>{copy.publicPriceDetails}</p>
      {!available && <p>{copy.publicPricingAvailability}</p>}
      {publicLegalEnabled() && <p><a href={termsPath}>{legal.terms}</a>{" · "}<a href={privacyPath}>{legal.privacy}</a>{" · "}<a href="https://www.paddle.com/legal/refund-policy">{copy.publicRefundPolicy}</a></p>}
    </div>
  </main>;
}
