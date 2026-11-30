"use client";

import { useState } from "react";
import { BrandLogo } from "@/components/BrandLogo";
import checkout from "@/components/billing/sandboxPlanCheckout.module.css";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import s from "./preview.module.css";

type Plan = "month" | "year";
const plans = {
  month: { title: "Monthly", amount: "€6", period: "month" },
  year: { title: "Yearly", amount: "€60", period: "year" },
} as const;

export function CheckoutJourneyPreview({ initialPlan, result }: { initialPlan: Plan; result?: "paid" | "cancelled" }) {
  const [plan, setPlan] = useState(initialPlan);

  return (
    <main className={`${theme.theme} ${s.page}`} data-colour-mode="app" lang="en">
      <div className={s.content}>
        <BrandLogo />
        <p className={s.note}>Interactive preview · no real account or payment</p>
        <h1>Billing &amp; subscriptions</h1>
        {result === "paid" ? (
          <section className={s.panel}>
            <h2>Dilum Premium</h2>
            <p role="status">Simulated payment confirmed. This demo account has Premium.</p>
            <p>{plans[initialPlan].title} · {plans[initialPlan].amount} per {plans[initialPlan].period}</p>
            <p><a href="/dev/checkout-preview">Restart preview</a></p>
          </section>
        ) : (
          <section className={s.panel}>
            <h2>Dilum Premium</h2>
            <p>Build your own vocabulary with AI assistance and practise it with spaced repetition.</p>
            {result === "cancelled" && <p role="status">You returned without paying. Your plan hasn’t changed.</p>}
            <fieldset className={checkout.plans}>
              <legend>Choose your plan</legend>
              <div className={checkout.planRow}>
                {(["month", "year"] as const).map(option => (
                  <label key={option} className={checkout.plan} data-selected={option === plan}>
                    <span><input type="radio" name="plan" checked={plan === option} onChange={() => setPlan(option)} />
                      {plans[option].title}
                    </span>
                    <strong>{plans[option].amount}</strong>
                  </label>
                ))}
              </div>
            </fieldset>
            <p className={checkout.terms}>Billed every {plans[plan].period}. Renews automatically until cancelled.</p>
            <a className={`${checkout.primary} ${s.continue}`}
              href={`http://127.0.0.1:4328/checkout/?preview=${plan}&journey=1`}>Continue to payment</a>
            <p className={s.note}>Payment opens on the Dilum site in this tab. You’ll return to 2000NL afterwards.</p>
          </section>
        )}
      </div>
    </main>
  );
}
