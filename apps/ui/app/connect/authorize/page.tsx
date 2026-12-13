"use client";
import { isAudioFilmsWebClient } from "@/lib/connect/audioFilmsClient";
import { TermsGate } from "@/components/legal/ManagedTerms";
import { InterfaceCatalogBoundary } from "@/components/system/InterfaceCatalogBoundary";

import React, { useEffect, useMemo, useState } from "react";
import { BookOpen, Clock3, Info, ListChecks } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { BrandLogo } from "@/components/BrandLogo";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import { supabase } from "@/lib/supabaseClient";
import { connectAuthorizePath } from "@/lib/connect/connectLoginResume";

import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import { localizedSection, formatMessage, type MessageCatalog } from "@/lib/i18n/catalog";
type ConnectCopy = MessageCatalog["features"]["connect"];
type ConnectErrorKey = keyof ConnectCopy["errors"];

function permissionDetails(id: string, clientId: string, copy: ConnectCopy) {
  switch (id) {
    case "platform:read":
      return { Icon: BookOpen, title: copy.permissions.dictionary, description: copy.permissions.dictionaryDetail };
    case "platform:write":
      return {
        Icon: ListChecks,
        title: copy.permissions.learning,
        description: isAudioFilmsWebClient(clientId) ? copy.permissions.audioFilmsLearningDetail : copy.scopes[id],
      };
    case "offline_access":
      return { Icon: Clock3, title: copy.permissions.persistent, description: copy.permissions.persistentDetail };
    default:
      return { Icon: Info, title: copy.unknownScope };
  }
}

type ClientMetadata = {
  clientId: string;
  displayName: string;
  clientType: string;
  redirectUri: string;
  scopes: Array<{ id: string; label: string }>;
  requiresPkce: boolean;
};

type PageState =
  | { status: "loading" }
  | { status: "login_required" }
  | { status: "ready"; user: User; metadata: ClientMetadata }
  | { status: "error"; errorKey: ConnectErrorKey };

function queryValue(params: URLSearchParams, key: string) {
  const value = params.get(key);
  return value && value.trim() ? value.trim() : "";
}

function declineRedirect(redirectUri: string, state: string) {
  const redirect = new URL(redirectUri);
  redirect.searchParams.set("error", "access_denied");
  if (state) redirect.searchParams.set("state", state);
  window.location.assign(redirect.href);
}

function ConnectAuthorizePageContent() {
  const language = useInterfaceLanguage();
  const copy = localizedSection("connect")[language];
  const [pageState, setPageState] = useState<PageState>({ status: "loading" });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(false);

  const params = useMemo(() => {
    if (typeof window === "undefined") return new URLSearchParams();
    return new URLSearchParams(window.location.search);
  }, []);

  const connectRequest = connectAuthorizePath(params);
  const clientId = queryValue(params, "client_id");
  const redirectUri = queryValue(params, "redirect_uri");
  const scope = queryValue(params, "scope");
  const state = params.get("state") ?? "";
  const responseType = queryValue(params, "response_type");
  const codeChallenge = queryValue(params, "code_challenge");
  const codeChallengeMethod = queryValue(params, "code_challenge_method") || "S256";

  useEffect(() => {
    let cancelled = false;
    let receivedAuthEvent = false;
    let applySession: ((user: User | null) => void) | undefined;

    async function load() {
      if (responseType !== "code") {
        setPageState({ status: "error", errorKey: "responseType" });
        return;
      }
      if (!connectRequest) {
        setPageState({ status: "error", errorKey: "incomplete" });
        return;
      }

      try {
        const metadataUrl = new URL(`/api/connect/clients/${clientId}`, window.location.origin);
        metadataUrl.searchParams.set("redirect_uri", redirectUri);
        metadataUrl.searchParams.set("scope", scope);

        const response = await fetch(metadataUrl, { cache: "no-store" });
        const payload = await response.json().catch(() => null);
        if (cancelled) return;
        if (!response.ok || !payload) {
          setPageState({
            status: "error",
            errorKey: payload?.error === "redirect_uri_not_allowed" ? "redirect" : "unavailable",
          });
          return;
        }

        const metadata: ClientMetadata = payload;
        if (metadata.requiresPkce && (codeChallengeMethod !== "S256" || !/^[a-zA-Z0-9_-]{43}$/.test(codeChallenge))) {
          setPageState({ status: "error", errorKey: "incomplete" });
          return;
        }

        applySession = (user) => {
          if (!cancelled) setPageState(user ? { status: "ready", user, metadata } : { status: "login_required" });
        };
        const { data } = await supabase.auth.getSession();
        if (!receivedAuthEvent) applySession(data.session?.user ?? null);
      } catch {
        if (!cancelled) setPageState({ status: "error", errorKey: "unavailable" });
      }
    }

    load();
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!applySession) return;
      receivedAuthEvent = true;
      applySession(session?.user ?? null);
    });

    return () => {
      cancelled = true;
      authListener.subscription.unsubscribe();
    };
  }, [clientId, codeChallenge, codeChallengeMethod, connectRequest, redirectUri, responseType, scope]);

  async function approve() {
    if (pageState.status !== "ready") return;
    setSubmitting(true);
    setSubmitError(false);

    try {
      const { data } = await supabase.auth.getSession();
      const accessToken = data.session?.access_token;
      if (!accessToken) {
        setPageState({ status: "login_required" });
        setSubmitting(false);
        return;
      }

      const response = await fetch("/api/connect/authorize/approve", {
        method: "POST",
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          clientId,
          redirectUri,
          scope,
          state,
          codeChallenge,
          codeChallengeMethod,
        }),
      });
      const payload = await response.json();
      if (response.ok && payload?.redirectTo) {
        window.location.assign(payload.redirectTo);
        return;
      }
    } catch {
      // Keep authentication and network details out of the consent screen.
    }

    setSubmitError(true);
    setSubmitting(false);
  }

  if (pageState.status === "login_required") {
    return <AuthScreen connectRequest={connectRequest} />;
  }

  if (pageState.status === "loading") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background-light px-4 text-slate-900 dark:bg-background-dark dark:text-white">
        <p className="text-sm font-semibold text-slate-500 dark:text-slate-300">{copy.loading}</p>
      </main>
    );
  }

  if (pageState.status === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background-light px-4 text-slate-900 dark:bg-background-dark dark:text-white">
        <div className="w-full max-w-md rounded-lg border border-red-200 bg-white p-6 text-center shadow-sm dark:border-red-900/60 dark:bg-slate-950">
          <p className="text-sm font-semibold text-red-700 dark:text-red-300">
            {copy.errors[pageState.errorKey]}
          </p>
        </div>
      </main>
    );
  }

  const { metadata, user } = pageState;

  return (
    <TermsGate>
      <main
        className={`${theme.theme} flex min-h-screen flex-col gap-[38px] bg-[var(--practice-canvas)] px-6 pb-8 pt-5 sm:gap-[58px] sm:px-8 sm:pt-6`}
        data-colour-mode="app"
      >
        <header className="flex min-h-9 items-center justify-between gap-4">
          <BrandLogo
            className="shrink-0 text-[length:var(--practice-text-title-sm)] font-normal leading-none tracking-[-0.04em] sm:text-[length:var(--practice-brand-size)]"
            accentClassName="text-[var(--practice-accent)]"
          />
          {user.email && (
            <p className="min-w-0 break-all text-end text-[length:var(--practice-text-caption)] text-[var(--practice-text-muted)]">
              <bdi>{user.email}</bdi>
            </p>
          )}
        </header>

        <section aria-labelledby="connect-title" className="mx-auto flex w-full max-w-[27rem] flex-col gap-7">
          <h1 id="connect-title" className="break-words text-[length:var(--practice-text-title)] font-semibold leading-tight tracking-tight sm:text-[length:var(--practice-text-page)]">
            {formatMessage(copy.title, { name: metadata.displayName })}
          </h1>

          <ul className="flex flex-col gap-5">
            {metadata.scopes.map(({ id }) => {
              const { Icon, title, description } = permissionDetails(id, metadata.clientId, copy);
              return (
                <li key={id} className="flex items-start gap-3">
                  <Icon aria-hidden="true" size={18} strokeWidth={1.75} className="mt-0.5 shrink-0 text-[var(--practice-accent)]" />
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <p className="text-[length:var(--practice-text-body)] font-semibold leading-snug">{title}</p>
                    {description && (
                      <p className="text-[length:var(--practice-text-small)] leading-[1.45] text-[var(--practice-text-secondary)]">
                        {description}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="flex flex-col gap-1">
            {submitError && (
              <p role="alert" className="mb-2 text-[length:var(--practice-text-body)] text-[var(--practice-danger)]">
                {copy.errors.failed}
              </p>
            )}
            <button
              type="button"
              onClick={approve}
              disabled={submitting}
              className="min-h-[var(--practice-action-height)] break-words rounded-[var(--practice-action-radius)] bg-[var(--practice-accent)] px-4 py-2 text-[length:var(--practice-text-body)] font-semibold text-[var(--practice-on-accent)] hover:bg-[var(--practice-accent-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--practice-focus)] disabled:cursor-not-allowed disabled:opacity-70"
            >
              {submitting ? copy.connecting : formatMessage(copy.approve, { name: metadata.displayName })}
            </button>
            <button
              type="button"
              onClick={() => declineRedirect(metadata.redirectUri, state)}
              disabled={submitting}
              className="min-h-[var(--practice-action-height)] rounded-[var(--practice-action-radius)] px-4 py-2 text-[length:var(--practice-text-body)] font-medium text-[var(--practice-text-secondary)] hover:bg-[var(--practice-surface-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--practice-focus)] disabled:cursor-not-allowed disabled:opacity-70"
            >
              {copy.cancel}
            </button>
          </div>
        </section>
      </main>
    </TermsGate>
  );
}

export default function ConnectAuthorizePage() {
  return <InterfaceCatalogBoundary><ConnectAuthorizePageContent /></InterfaceCatalogBoundary>;
}
