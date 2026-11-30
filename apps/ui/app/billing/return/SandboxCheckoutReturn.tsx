"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getUiMessages } from "@/lib/uiMessages";
import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import {
  clearSandboxWebsiteCheckout,
  getSandboxCheckoutStatus,
  readSavedSandboxWebsiteCheckout,
} from "@/lib/billing/sandboxTransactionClient";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import s from "@/app/pricing/pricing.module.css";

type State = "billingLoading" | "completed" | "confirmedWithFulfillment" | "canceled" | "pending" | "statusError" | "checkoutNotConfigured";

export function SandboxCheckoutReturn({ checkoutHost, fulfillment }: { checkoutHost: string; fulfillment: boolean }) {
  const language = useInterfaceLanguage();
  const copy = getUiMessages(language).settings.premiumOffer;
  const [state, setState] = useState<State>("billingLoading");
  const [attempt, setAttempt] = useState(0);
  const [checkoutUrl, setCheckoutUrl] = useState<string>();

  useEffect(() => {
    const checkout = readSavedSandboxWebsiteCheckout();
    if (!checkout || new URL(checkout.url).host !== checkoutHost) {
      setState("checkoutNotConfigured");
      return;
    }
    let mounted = true;
    setState("billingLoading");
    void getSandboxCheckoutStatus(checkout.receipt).then(status => {
      if (!mounted) return;
      if (status !== "pending") clearSandboxWebsiteCheckout();
      setCheckoutUrl(status === "pending" ? checkout.url : undefined);
      setState(status === "completed" && fulfillment ? "confirmedWithFulfillment" : status);
    }).catch(() => {
      if (mounted) setState("statusError");
    });
    return () => { mounted = false; };
  }, [attempt, checkoutHost, fulfillment]);

  return <main className={`${theme.theme} ${s.page}`} data-colour-mode="app" lang={language}>
    <div className={`${s.content} space-y-4`}>
      <h1 className="text-xl font-semibold">{copy.name}</h1>
      <p>{copy.sandboxEnabled}</p>
      <p role="status">{copy[state]}</p>
      {(state === "pending" || state === "statusError") && <button type="button" className="underline"
        onClick={() => setAttempt(value => value + 1)}>{copy.checkPayment}</button>}
      {state === "pending" && checkoutUrl && <p><a href={checkoutUrl}>{copy.checkout}</a></p>}
      <p><Link href="/?destination=settings">{copy.back}</Link></p>
    </div>
  </main>;
}
