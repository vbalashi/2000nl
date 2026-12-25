"use client";

import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import { useEffect, useState } from "react";
import Link from "next/link";
import { BILLING_SETTINGS_HREF } from "@/components/navigation/appDestination";
import { useCommercialEnabled } from "@/lib/accessPolicyClient";
import { getUiMessages } from "@/lib/uiMessages";
import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import { abandonSandboxCheckout, getSandboxCheckoutStatus } from "@/lib/billing/sandboxTransactionClient";
import { abandonLiveCheckout, getLiveCheckoutStatus } from "@/lib/billing/liveTransactionClient";
import { InvalidCheckoutReceipt, clearWebsiteCheckout, readWebsiteCheckout } from "@/lib/billing/websiteCheckoutClient";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import s from "@/app/pricing/pricing.module.css";

type State = "billingLoading" | "completed" | "confirmedWithFulfillment" | "canceled" | "pending" | "statusError" | "checkoutNotConfigured";

export function WebsiteCheckoutReturn({ checkoutOrigin, production, sandboxFulfillment, liveFulfillment }: {
  checkoutOrigin: string;
  production: boolean;
  sandboxFulfillment: boolean;
  liveFulfillment: boolean;
}) {
  const commercialEnabled = useCommercialEnabled();
  const language = useInterfaceLanguage();
  const copy = getUiMessages(language).settings.premiumOffer;
  const [state, setState] = useState<State>("billingLoading");
  const [attempt, setAttempt] = useState(0);
  const [checkoutUrl, setCheckoutUrl] = useState<string>();
  const [canceling, setCanceling] = useState(false);

  async function cancelCheckout() {
    const checkout = readWebsiteCheckout();
    if (!checkout || canceling || new URL(checkout.url).origin !== checkoutOrigin || (production && checkout.mode !== "live")) return;
    setCanceling(true);
    try {
      const abandon = checkout.mode === "live" ? abandonLiveCheckout : abandonSandboxCheckout;
      if (await abandon(checkout.receipt) === "canceled") {
        clearWebsiteCheckout();
        setCheckoutUrl(undefined);
        setState("canceled");
      } else {
        setAttempt(value => value + 1);
      }
    } catch {
      setState("statusError");
    } finally {
      setCanceling(false);
    }
  }

  useEffect(() => {
    const checkout = readWebsiteCheckout();
    if (!checkout || new URL(checkout.url).origin !== checkoutOrigin || (production && checkout.mode !== "live")) {
      setState("checkoutNotConfigured");
      return;
    }
    let mounted = true;
    setState("billingLoading");
    const isLive = checkout.mode === "live";
    const getStatus = isLive ? getLiveCheckoutStatus : getSandboxCheckoutStatus;
    const fulfillment = isLive ? liveFulfillment : sandboxFulfillment;
    void getStatus(checkout.receipt).then(status => {
      if (!mounted) return;
      if (status !== "pending") clearWebsiteCheckout();
      setCheckoutUrl(status === "pending" ? checkout.url : undefined);
      setState(status === "completed" && fulfillment ? "confirmedWithFulfillment" : status);
    }).catch((error: unknown) => {
      if (!mounted) return;
      if (error instanceof InvalidCheckoutReceipt) {
        // Remove the expired browser receipt so the next click can resume via the server.
        clearWebsiteCheckout();
        setCheckoutUrl(undefined);
        setState("checkoutNotConfigured");
      } else {
        setState("statusError");
      }
    });
    return () => { mounted = false; };
  }, [attempt, checkoutOrigin, production, sandboxFulfillment, liveFulfillment]);

  const liveCopy = {
    completed: copy.liveCompleted,
    confirmedWithFulfillment: copy.liveCompleted,
    canceled: copy.liveCanceled,
    checkoutNotConfigured: copy.liveUnavailable,
  };
  const status = production && state in liveCopy ? liveCopy[state as keyof typeof liveCopy] : copy[state];

  return <main className={`${theme.theme} ${s.page}`} data-colour-mode="app" lang={language}>
    <div className={`${s.content} space-y-4`}>
      <h1 className="text-xl font-semibold">{copy.name}</h1>
      {!production && <p>{copy.sandboxEnabled}</p>}
      {state === "billingLoading" ? <ReadPlaceholder label={status}/> : <p role="status">{status}</p>}
      {(state === "pending" || state === "statusError") && <button type="button" className="underline"
        disabled={canceling} onClick={() => setAttempt(value => value + 1)}>{production ? copy.liveCheckPayment : copy.checkPayment}</button>}
      {commercialEnabled && state === "pending" && checkoutUrl && <p><a href={checkoutUrl}>{production ? copy.liveCheckout : copy.checkout}</a></p>}
      {state === "pending" && checkoutUrl && <button type="button" className="underline" disabled={canceling}
        onClick={() => void cancelCheckout()}>{copy.liveRecoveryAction}</button>}
      <p><Link href={commercialEnabled ? BILLING_SETTINGS_HREF : "/"}>{copy.back}</Link></p>
    </div>
  </main>;
}
