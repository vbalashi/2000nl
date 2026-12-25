"use client";

import {useCommercialEnabled} from "@/lib/accessPolicyClient";
import {getInterfaceCatalog} from "@/lib/i18n/catalog";
import {useInterfaceLanguage} from "@/lib/i18n/useInterfaceLanguage";
import {privacyPath, termsPath} from "@/lib/legal/serviceTerms";

export function PublicProductLinks({showPolicies}: {showPolicies: boolean}) {
  const language = useInterfaceLanguage();
  const catalog = getInterfaceCatalog(language);
  const pricing = catalog.ui.settings.premiumOffer;
  const legal = catalog.features.serviceTerms;

  const commercialEnabled = useCommercialEnabled();
  if (!commercialEnabled && !showPolicies) return null;

  return (
    <footer lang={language} className="flex flex-wrap justify-center gap-x-4 gap-y-2 px-4 py-4 text-sm">
      {commercialEnabled && <a className="underline" href={language === "en" ? "/pricing" : `/pricing?language=${language}`}>{pricing.publicPricingTitle}</a>}
      {showPolicies && <>
        <a className="underline" href={termsPath}>{legal.terms}</a>
        <a className="underline" href={privacyPath}>{legal.privacy}</a>
        {commercialEnabled && <a className="underline" href="https://www.paddle.com/legal/refund-policy">{pricing.publicRefundPolicy}</a>}
      </>}
    </footer>
  );
}
