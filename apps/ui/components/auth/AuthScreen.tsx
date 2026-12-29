"use client";
import { useBackLayer } from "@/components/navigation/useBackLayer";
import { getInterfaceCatalog, localizedSection, type MessageCatalog } from "@/lib/i18n/catalog";

import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import { LegalLinks } from "@/components/legal/LegalLinks";
import React, { useEffect, useState } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { supabase } from "@/lib/supabaseClient";
import { noteCollectionLogin } from "@/lib/diagnostics/collectionMilestones";
import { linkedCollectionId, rememberCollectionLogin } from "@/lib/collections/linkedCollection";
import { collectionCallback } from "@/lib/collections/publicDestination";
import { saveConnectLoginResume } from "@/lib/connect/connectLoginResume";
import type { ConnectAppearance } from "@/lib/connect/connectAppearance";
import { BrandLogo } from "@/components/BrandLogo";

import Image from "next/image";
import { X } from "lucide-react";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import styles from "./AccessCard.module.css";

const PENDING_OTP_STORAGE_KEY = "auth:pendingOtpEmail";

const DEFAULT_OTP_LENGTH = 8;
const OTP_LENGTH = (() => {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_OTP_LENGTH;
  if (!raw) {
    return DEFAULT_OTP_LENGTH;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_OTP_LENGTH;
  }
  return parsed;
})();
const OTP_PLACEHOLDER = Array.from({ length: OTP_LENGTH }, (_, i) =>
  String((i + 1) % 10)
).join("");

const translations = localizedSection("auth");

export function AuthScreen({ footer, connectRequest, connectBrand, collectionSlug, premium, onReturn, returnLabel, art, header }: {
  onReturn?: () => void;
  returnLabel?: string;
  art?: string;
  header?: ReactNode;
  collectionSlug?: string;
  premium?: boolean;
  footer?: ReactNode;
  connectRequest?: string;
  connectBrand?: ConnectAppearance;
} = {}) {

  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [showOtpEntry, setShowOtpEntry] = useState(false);
  const [message, setMessage] = useState<keyof MessageCatalog["features"]["auth"] | null>(null);
  const [messageType, setMessageType] = useState<"error" | "success">("error");
  const [loading, setLoading] = useState(false);
  const lang = useInterfaceLanguage();

  useEffect(() => {
    // Restore OTP flow state after refresh or when returning from mail app.
    try {
      const storedEmail = window.localStorage.getItem(PENDING_OTP_STORAGE_KEY);
      if (storedEmail) {
        setEmail(storedEmail);
        setOtpSent(true);
      }
    } catch {
      // ignore
    }
  }, []);

  const rememberLogin = () => {
    saveConnectLoginResume(connectRequest);
    rememberCollectionLogin(!connectRequest && !collectionSlug ? linkedCollectionId(new URL(window.location.href)) : undefined);
  };
  const clearLogin = () => {
    saveConnectLoginResume();
    rememberCollectionLogin();
  };

  const handleSendOtp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage(null);
    setLoading(true);

    // OTP-only authentication (passwordless)
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin;
    rememberLogin();
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: collectionCallback(siteUrl, collectionSlug),
      },
    });

    if (error) {
      clearLogin();
      setMessageType("error");
      setMessage("sendError");
    } else {
      setMessageType("success");
      setMessage("successMessage");
      setOtpSent(true);
      try {
        window.localStorage.setItem(PENDING_OTP_STORAGE_KEY, email);
      } catch {
        // ignore
      }
    }

    setLoading(false);
  };

  const handleVerifyOtp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage(null);
    setLoading(true);

    const { data, error } = await supabase.auth.verifyOtp({
      email,
      token: otp,
      type: "email",
    });

    if (error) {
      setMessageType("error");
      setMessage("verifyError");
    } else {
      clearLogin();
      setMessageType("success");
      if (collectionSlug) noteCollectionLogin(data?.user);
      setMessage("loginSuccess");
      try {
        window.localStorage.removeItem(PENDING_OTP_STORAGE_KEY);
      } catch {
        // ignore
      }
      // Session is set, user will be redirected by the app
    }

    setLoading(false);
  };

  const handleResend = async () => {
    setOtp("");
    setMessage(null);
    setLoading(true);

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin;
    rememberLogin();
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: collectionCallback(siteUrl, collectionSlug),
      },
    });

    if (error) {
      clearLogin();
      setMessageType("error");
      setMessage("sendError");
    } else {
      setMessageType("success");
      setMessage("successMessage");
    }

    setLoading(false);
  };

  const handleGoogleSignIn = async () => {
    setMessage(null);
    setLoading(true);
    try {
      window.localStorage.removeItem(PENDING_OTP_STORAGE_KEY);
    } catch {
      // ignore
    }

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin;
    clearLogin();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: collectionCallback(siteUrl, collectionSlug),
        queryParams: {
          access_type: "offline",
          prompt: "consent",
        },
        skipBrowserRedirect: true,
      },
    });

    if (error) {
      setMessageType("error");
      setMessage("googleError");
      setLoading(false);
      return;
    }

    if (data?.url) {
      rememberLogin();
      window.location.assign(data.url);
      return;
    }

    setMessageType("error");
    setMessage("googleError");
    setLoading(false);
  };

  const handleChangeEmail = () => {
    setOtpSent(false);
    setOtp("");
    setShowOtpEntry(false);
    setMessage(null);
    try {
      window.localStorage.removeItem(PENDING_OTP_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  useBackLayer(otpSent || showOtpEntry, () => {
    if (otpSent) handleChangeEmail();
    else setShowOtpEntry(false);
  });

  const t = translations[lang];
  const handleOtpChange = (event: ChangeEvent<HTMLInputElement>) => {
    const digitsOnly = event.target.value.replace(/\D/g, "");
    setMessage(null);
    setOtp(digitsOnly.slice(0, OTP_LENGTH));
  };

  const { common, ui, features } = getInterfaceCatalog(lang);
  const code = otpSent || showOtpEntry;
  const leave = () => { handleChangeEmail(); onReturn?.(); };
  useBackLayer(Boolean(onReturn) && !code, leave);
  const google = <button className={styles.google} disabled={loading} onClick={handleGoogleSignIn}>{t.googleButton}</button>;
  const panel = <div className={`${styles.card} ${onReturn ? styles.embedded : ""}`}>
    {onReturn && !connectBrand && <button className={styles.close} aria-label={common.close} onClick={leave}><X size={18}/></button>}
    {connectBrand
      ? <p className={styles.connectKicker}>{features.connect.brand}</p>
      : <Image src={art || "/icons/learning-cards.svg"} unoptimized width={120} height={120} alt="" />}
    <h1>{code ? t.otpLabel : features.guestCollection.loginTitle}</h1>
    {code && !showOtpEntry ? <p>{otpSent && t.successMessage}<strong className="block" dir="ltr">{email}</strong></p> : <p>{t.title}</p>}
    {!code && connectBrand && <>{google}<p className={styles.connectDivider}>{t.orDivider}</p></>}
    <form onSubmit={code ? handleVerifyOtp : handleSendOtp}>
      {showOtpEntry && <label>{t.emailLabel}
        <input required type="email" dir="ltr" autoComplete="email" value={email} disabled={loading}
          onChange={event => setEmail(event.target.value)}/>
      </label>}
      {code ? <label>{t.otpLabel}
        <input key="code" required autoFocus dir="ltr" inputMode="numeric" autoComplete="one-time-code"
          placeholder={OTP_PLACEHOLDER} value={otp} onChange={handleOtpChange} disabled={loading}/>
      </label> : <label>{t.emailLabel}
        <input key="address" required type="email" dir="ltr" autoComplete="email" disabled={loading}
          placeholder={t.emailPlaceholder} value={email} onChange={event => { setEmail(event.target.value); setMessage(null); }}/>
      </label>}
      {message && message !== "successMessage" && <p role={messageType === "error" ? "alert" : "status"}>{t[message]}</p>}
      <button className={styles.primary} disabled={loading || (code && otp.length !== OTP_LENGTH)}>
        {code ? loading ? t.verifyLoading : onReturn && collectionSlug && !premium && !connectBrand ? features.guestCollection.save : t.verifyButton
          : loading ? t.submitLoading : t.submitButton}
      </button>
    </form>
    {code ? <>
      <button disabled={loading || !email} onClick={handleResend}>{t.resendButton}</button>
      <button disabled={loading} onClick={handleChangeEmail}>{t.changeEmail}</button>
    </> : <>
      <button disabled={loading} onClick={() => { setMessage(null); setShowOtpEntry(true); }}>{t.haveCodeToggle}</button>
      {!connectBrand && <><p>{t.orDivider}</p>{google}</>}
    </>}
    {onReturn && <button className={styles.back} onClick={leave}>{returnLabel ?? ui.trainingHistory.back}</button>}
    {!footer && <LegalLinks/>}
  </div>;
  return <div className={`${theme.theme} ${styles.page}`} data-colour-mode={connectBrand === "audiofilms" ? undefined : "app"} data-connect-brand={connectBrand}>
    <div className={styles.wrap}>
      {header ?? <div className={styles.header}><BrandLogo className="text-xl font-medium" accentClassName="text-inherit"/></div>}
      {panel}
      {footer}
    </div>
  </div>;
}
