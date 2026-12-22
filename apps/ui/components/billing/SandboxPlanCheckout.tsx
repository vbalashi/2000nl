"use client";

import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { formatUiMessage, getUiMessages } from "@/lib/uiMessages";
import { fetchSandboxCatalog } from "@/lib/billing/fetchSandboxCatalog";
import { prepareSandboxOffer, type SandboxCheckoutSummary } from "@/lib/billing/paddleSandboxClient";
import { getSandboxCheckoutStatus, startSandboxCheckout } from "@/lib/billing/sandboxTransactionClient";
import { fetchLiveCatalog } from "@/lib/billing/fetchLiveCatalog";
import { prepareLiveOffer } from "@/lib/billing/paddleLiveClient";
import { abandonLiveCheckout, cancelPendingLiveCheckout, getLiveCheckoutStatus, startLiveCheckout } from "@/lib/billing/liveTransactionClient";
import { InvalidCheckoutReceipt, readWebsiteCheckout, saveWebsiteCheckout } from "@/lib/billing/websiteCheckoutClient";
import s from "./sandboxPlanCheckout.module.css";

type Plan = "month" | "year";
type Offer = Awaited<ReturnType<typeof prepareSandboxOffer>>;
type CheckoutPhase = "selectable" | "pending" | "completed";
type CheckoutTransaction = Awaited<ReturnType<typeof startSandboxCheckout>>;
export type SandboxCheckoutClient = {
  prepare(signal: AbortSignal): Promise<{ offer: Offer; checkoutReady: boolean; fulfillment: boolean; sandbox?: true } | null>;
  start: typeof startSandboxCheckout;
  status: typeof getSandboxCheckoutStatus;
  abandon?: typeof abandonLiveCheckout;
  cancelPending?: typeof cancelPendingLiveCheckout;
};

const paddleClient: SandboxCheckoutClient = {
  async prepare(signal) {
    const catalog = await fetchSandboxCatalog(signal);
    if (signal.aborted) return null;
    return { offer: await prepareSandboxOffer(catalog), checkoutReady: catalog.checkoutReady, fulfillment: catalog.fulfillment };
  },
  start: startSandboxCheckout,
  status: getSandboxCheckoutStatus,
};

const liveClient: SandboxCheckoutClient = {
  async prepare(signal) {
    const catalog = await fetchLiveCatalog(signal);
    if (signal.aborted) return null;
    return { offer: await prepareLiveOffer(catalog), checkoutReady: catalog.checkoutReady, fulfillment: catalog.fulfillment, sandbox: catalog.sandbox };
  },
  start: startLiveCheckout,
  status: getLiveCheckoutStatus,
  abandon: abandonLiveCheckout,
  cancelPending: cancelPendingLiveCheckout,
};

export function SandboxPlanCheckout({ language, freeAction, client, mode = "sandbox", onDismissLockChange, onContinueTraining }: {
  language: string;
  freeAction?: ReactNode;
  client?: SandboxCheckoutClient;
  mode?: "sandbox" | "live";
  onDismissLockChange?: (locked: boolean) => void;
  onContinueTraining?: () => void;
}) {
  const checkoutClient = client ?? (mode === "live" ? liveClient : paddleClient);
  const planGroup = useId();
  const frameClass = `paddle-frame-${planGroup.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const heading = useRef<HTMLHeadingElement>(null);
  const checkoutButton = useRef<HTMLButtonElement>(null);
  const settingsLink = useRef<HTMLAnchorElement>(null);
  const continueTrainingButton = useRef<HTMLButtonElement>(null);
  const region = useRef<HTMLElement>(null);
  const restoreFocus = useRef(false);
  const messages = getUiMessages(language);
  const copy = messages.settings.premiumOffer;
  const [plan, setPlan] = useState<Plan>("year");
  const [offer, setOffer] = useState<Offer | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [checkoutReady, setCheckoutReady] = useState(false);
  const [rehearsal, setRehearsal] = useState(false);
  const [fulfillment, setFulfillment] = useState(false);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState<"liveRecoveryDone" | "liveRecoveryPending" | "liveRecoveryError" | null>(null);
  const [transaction, setTransaction] = useState<CheckoutTransaction | null>(null);
  const [summary, setSummary] = useState<SandboxCheckoutSummary | null>(null);
  const [phase, setPhase] = useState<CheckoutPhase>("selectable");
  const [frameClosed, setFrameClosed] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<"completed" | "canceled" | "pending" | "statusError" | "invalidReceipt" | null>(null);
  const busy = useRef(false);
  const mounted = useRef(false);
  const checkoutSession = useRef<ReturnType<Offer["open"]> | null>(null);
  const statusVerified = useRef(false);
  const abandonRequested = useRef(false);
  const awaitingVerification = Boolean(transaction) && (phase !== "selectable" || frameClosed) &&
    paymentStatus !== "completed" && paymentStatus !== "canceled";

  useLayoutEffect(() => {
    // Paddle can lock dismissal and the receipt request can settle before React renders the locked state.
    onDismissLockChange?.(awaitingVerification);
  }, [awaitingVerification, onDismissLockChange, transaction]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const prepared = await checkoutClient.prepare(controller.signal);
      if (!controller.signal.aborted && prepared) {
        setOffer(prepared.offer);
        setCheckoutReady(prepared.checkoutReady);
        setFulfillment(prepared.fulfillment);
        setRehearsal(prepared.sandbox === true);
      }
    }
    void load().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [attempt, checkoutClient]);

  const handleVerificationError = useCallback((error: unknown) => {
    if (!mounted.current) return;
    if (error instanceof InvalidCheckoutReceipt) {
      setTransaction(null);
      setPaymentStatus("invalidReceipt");
    } else {
      setPaymentStatus("statusError");
    }
  }, []);

  useEffect(() => {
    if (!offer || !region.current || !transaction) return;
    heading.current?.focus();
    let observedPhase: CheckoutPhase = "selectable";
    const timeout = setTimeout(() => {
      if (observedPhase !== "selectable") {
        if (!statusVerified.current) setPaymentStatus("pending");
        return;
      }
      setFailed(true);
      setTransaction(null);
    }, 20000);
    try {
      checkoutSession.current = offer.open(transaction.transactionId, {
        frameTarget: frameClass,
        theme: getComputedStyle(region.current).colorScheme === "dark" ? "dark" : "light",
        onSummary: details => {
          clearTimeout(timeout);
          setSummary(details);
        },
        onPhase: next => {
          observedPhase = next;
          if (next !== "selectable" && !statusVerified.current) onDismissLockChange?.(true);
          setPhase(next);
        },
        onClose: abandoned => {
          clearTimeout(timeout);
          if (abandoned) {
            if (!checkoutClient.abandon) {
              restoreFocus.current = true;
              setTransaction(null);
              setPaymentStatus(null);
            } else {
              onDismissLockChange?.(true);
              abandonRequested.current = true;
              setFrameClosed(true);
              setCheckoutBusy(true);
              void checkoutClient.abandon(transaction.receipt).then(status => {
                if (!mounted.current) return;
                if (status === "canceled") {
                  restoreFocus.current = true;
                  setTransaction(null);
                  setPaymentStatus(null);
                } else setPaymentStatus("pending");
              }).catch(handleVerificationError)
                .finally(() => { if (mounted.current) setCheckoutBusy(false); });
            }
          } else {
            if (!statusVerified.current) onDismissLockChange?.(true);
            setFrameClosed(true);
          }
        },
      });
    } catch {
      clearTimeout(timeout);
      if (observedPhase !== "selectable") {
        setFrameClosed(true);
        setPaymentStatus("pending");
      } else {
        setFailed(true);
        setTransaction(null);
      }
    }
    return () => {
      clearTimeout(timeout);
      checkoutSession.current?.dispose();
      checkoutSession.current = null;
    };
  }, [checkoutClient, frameClass, handleVerificationError, offer, onDismissLockChange, transaction]);

  useEffect(() => {
    if (!transaction && restoreFocus.current) {
      checkoutButton.current?.focus({ preventScroll: true });
      restoreFocus.current = false;
    }
  }, [transaction]);

  useEffect(() => {
    if (paymentStatus === "completed") continueTrainingButton.current?.focus();
    if (paymentStatus === "invalidReceipt") settingsLink.current?.focus();
  }, [paymentStatus]);

  async function cancelPendingCheckout() {
    if (!checkoutClient.cancelPending || busy.current) return;
    busy.current = true;
    setCheckoutBusy(true);
    setRecoveryNotice(null);
    try {
      const status = await checkoutClient.cancelPending();
      if (!mounted.current) return;
      setRecoveryNotice(status === "pending" ? "liveRecoveryPending" : "liveRecoveryDone");
      if (status !== "pending") setFailed(false);
    } catch {
      if (mounted.current) setRecoveryNotice("liveRecoveryError");
    } finally {
      busy.current = false;
      if (mounted.current) setCheckoutBusy(false);
    }
  }

  async function startCheckout() {
    if (!offer || !checkoutReady || busy.current || transaction) return;
    busy.current = true;
    setCheckoutBusy(true);
    setRecoveryNotice(null);
    try {
      const saved = readWebsiteCheckout();
      if (saved?.mode === mode) {
        window.location.assign("/billing/return");
        return;
      }
      const next = await checkoutClient.start(plan);
      if (!mounted.current) return;
      if (next.url) {
        saveWebsiteCheckout({ ...next, url: next.url, mode });
        window.location.assign(next.url);
        return;
      }
      statusVerified.current = false;
      abandonRequested.current = false;
      setSummary(null);
      setPhase("selectable");
      setFrameClosed(false);
      setPaymentStatus(null);
      setTransaction(next);
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      busy.current = false;
      if (mounted.current) setCheckoutBusy(false);
    }
  }

  async function refreshPayment() {
    if (!transaction || busy.current) return;
    busy.current = true;
    setCheckoutBusy(true);
    try {
      let status = abandonRequested.current && checkoutClient.abandon
        ? await checkoutClient.abandon(transaction.receipt)
        : await checkoutClient.status(transaction.receipt);
      if (status === "canceled" && checkoutClient.abandon && !abandonRequested.current) status = await checkoutClient.abandon(transaction.receipt);
      if (mounted.current) {
        statusVerified.current = status === "completed" || status === "canceled";
        setPaymentStatus(status);
      }
    } catch (error) {
      handleVerificationError(error);
    } finally {
      busy.current = false;
      if (mounted.current) setCheckoutBusy(false);
    }
  }

  if (paymentStatus === "invalidReceipt") {
    return (
      <section className={s.offer}>
        <p className={s.notice} role="status">{formatUiMessage(copy.invalidReceipt, {
          settings: messages.navigation.settings,
          billing: messages.settings.billing,
        })}</p>
        <a ref={settingsLink} className={s.secondary} href="/?destination=settings" target="_blank" rel="noopener">
          {messages.navigation.settings}
        </a>
        {onContinueTraining && <button type="button" className={s.primary} onClick={onContinueTraining}>
          {messages.trainingOverview.continue}
        </button>}
      </section>
    );
  }

  const terms = copy[plan === "month" ? "monthlyTerms" : "yearlyTerms"];
  const formatAmount = summary && new Intl.NumberFormat(language, { style: "currency", currency: summary.currency, currencyDisplay: "code" });
  const showFrame = !frameClosed && paymentStatus !== "completed" && paymentStatus !== "canceled";
  const notice = mode === "live"
    ? failed ? copy.liveUnavailable : paymentStatus === "completed" ? copy.liveCompleted : paymentStatus === "canceled" ? copy.liveCanceled :
      paymentStatus ? copy[paymentStatus] : !offer ? copy.loading : checkoutReady ? copy.liveReady : copy.liveNotConfigured
    : failed ? copy.unavailable : paymentStatus ? copy[paymentStatus === "completed" && fulfillment ? "confirmedWithFulfillment" : paymentStatus] :
      !offer ? copy.loading : checkoutReady ? copy[fulfillment ? "sandboxEnabled" : "sandbox"] : copy.checkoutNotConfigured;

  return (
    <section ref={region} className={s.offer} data-checkout-active={transaction ? "true" : undefined}>
      {transaction ? (
        <>
          <div className={s.paymentBar}>
            <h2 ref={heading} tabIndex={-1}>{copy.paymentDetails}</h2>
            {phase === "selectable" && !frameClosed && <button type="button" className={s.back} disabled={checkoutBusy}
              onClick={() => checkoutSession.current?.closeIfUnpaid()}>
              <ArrowLeft size={16} aria-hidden="true" />{copy.changePlan}
            </button>}
          </div>
          <section className={s.summary} aria-labelledby={`${frameClass}-summary`}>
            <h3 id={`${frameClass}-summary`}>{copy.orderSummary}</h3>
            <p className={s.lineItem}><strong>{copy.name}</strong><span>{copy[plan]}</span></p>
            <p className={s.terms}>{terms}</p>
            {summary && formatAmount && (
              <dl className={s.amounts}>
                <div><dt>{copy.subtotal}</dt><dd>{formatAmount.format(summary.subtotal)}</dd></div>
                {summary.discount > 0 && <div><dt>{copy.checkoutDiscount}</dt><dd>{formatAmount.format(-summary.discount)}</dd></div>}
                <div><dt>{copy.salesTax}</dt><dd>{formatAmount.format(summary.tax)}</dd></div>
                {summary.credit > 0 && <div><dt>{copy.checkoutCredit}</dt><dd>{formatAmount.format(-summary.credit)}</dd></div>}
                <div className={s.due}><dt>{copy.totalDue}</dt><dd>{formatAmount.format(summary.due)}</dd></div>
                <div className={s.renewal}><dt>{copy.renewalTotal}</dt><dd>{formatAmount.format(summary.renewal)}</dd></div>
              </dl>
            )}
          </section>
          {showFrame && <div className={s.paymentBody}>
            {!summary && <p className={s.frameStatus} role="status">{copy.openingPaddle}</p>}
            <div className={`${s.checkoutFrame} ${frameClass}`} data-ready={summary ? "true" : undefined} />
          </div>}
          {awaitingVerification && (frameClosed || phase === "completed" || paymentStatus != null) &&
            <button type="button" className={s.primary} disabled={checkoutBusy} onClick={refreshPayment}>{mode === "live" ? copy.liveCheckPayment : copy.checkPayment}</button>}
          {paymentStatus === "canceled" && <button type="button" className={s.secondary} disabled={checkoutBusy}
            onClick={() => {
              restoreFocus.current = true;
              setTransaction(null);
              setPaymentStatus(null);
            }}>{mode === "live" ? copy.liveNewCheckout : copy.newCheckout}</button>}
        </>
      ) : (
        <>
          <fieldset className={s.plans} disabled={!offer || checkoutBusy}>
            <legend>{copy.premiumPlans}</legend>
            <div className={s.planRow}>
              {(["month", "year"] as const).map(option => (
                <label key={option} className={s.plan} data-selected={option === plan}>
                  <span><input type="radio" name={planGroup} checked={option === plan} onChange={() => setPlan(option)} />
                    {copy[option]}
                  </span>
                  {offer && <strong>{offer.amounts[option]}</strong>}
                </label>
              ))}
            </div>
          </fieldset>
          <p className={s.terms}>{terms}</p>
          <button ref={checkoutButton} type="button" className={s.primary}
            disabled={!offer || !checkoutReady || failed || checkoutBusy} onClick={startCheckout}>{mode === "live" ? copy.liveCheckout : copy.checkout}</button>
          {mode === "live" && checkoutClient.cancelPending && <button type="button" className={s.secondary}
            disabled={checkoutBusy} onClick={cancelPendingCheckout}>{copy.liveRecoveryAction}</button>}
          {recoveryNotice && <p role="status">{copy[recoveryNotice]}</p>}
          {freeAction}
        </>
      )}
      {rehearsal && <p className={s.notice}>{copy.sandboxEnabled}</p>}
      {!offer && !failed && !paymentStatus ? <ReadPlaceholder label={copy.loading}/> :
        <p className={s.notice} role="status">{notice}</p>}
      {transaction && paymentStatus === "completed" && onContinueTraining && (
        <button ref={continueTrainingButton} type="button" className={s.primary} onClick={onContinueTraining}>
          {messages.trainingOverview.continue}
        </button>
      )}
      {failed && <button type="button" className={s.secondary} onClick={() => {
        setFailed(false);
        setOffer(null);
        setAttempt(value => value + 1);
      }}>{copy.retry}</button>}
    </section>
  );
}
