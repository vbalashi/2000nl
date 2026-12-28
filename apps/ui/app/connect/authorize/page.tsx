"use client";
import { ReadPlaceholder } from "@/components/practice/ui/ReadPlaceholder";
import { isAudioFilmsWebClient } from "@/lib/connect/audioFilmsClient";
import { TermsGate } from "@/components/legal/ManagedTerms";
import { InterfaceCatalogBoundary } from "@/components/system/InterfaceCatalogBoundary";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Clock3, Info, ListChecks } from "lucide-react";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { AuthSessionRecovery } from "@/components/auth/AuthSessionRecovery";
import { BrandLogo } from "@/components/BrandLogo";
import theme from "@/components/practice/ui/practiceTheme.module.css";
import { readBrowserSessionBeforeDeadline } from "@/lib/auth/browserSession";
import { useBrowserSession } from "@/lib/auth/useBrowserSession";
import { connectAuthorizePath } from "@/lib/connect/connectLoginResume";
import { connectAppearance } from "@/lib/connect/connectAppearance";
import accessStyles from "@/components/auth/AccessCard.module.css";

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

type MetadataState =
  | { status: "loading" }
  | { status: "ready"; metadata: ClientMetadata }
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
  const [metadataState, setMetadataState] = useState<MetadataState>({ status: "loading" });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(false);
  const approvalInFlight = useRef(false);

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

  const { state: authState, retry: retrySession } = useBrowserSession(Boolean(connectRequest) && responseType === "code");
  const user = authState.status === "resolved" ? authState.session?.user : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      setMetadataState({ status: "error", errorKey: "unavailable" });
    }, 10_000);

    async function load() {
      if (responseType !== "code") {
        setMetadataState({ status: "error", errorKey: "responseType" });
        return;
      }
      if (!connectRequest) {
        setMetadataState({ status: "error", errorKey: "incomplete" });
        return;
      }

      try {
        const metadataUrl = new URL(`/api/connect/clients/${clientId}`, window.location.origin);
        metadataUrl.searchParams.set("redirect_uri", redirectUri);
        metadataUrl.searchParams.set("scope", scope);

        const response = await fetch(metadataUrl, { cache: "no-store", signal: controller.signal });
        const payload = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!response.ok || !payload) {
          setMetadataState({
            status: "error",
            errorKey: payload?.error === "redirect_uri_not_allowed" ? "redirect" : "unavailable",
          });
          return;
        }

        const metadata: ClientMetadata = payload;
        if (metadata.requiresPkce && (codeChallengeMethod !== "S256" || !/^[a-zA-Z0-9_-]{43}$/.test(codeChallenge))) {
          setMetadataState({ status: "error", errorKey: "incomplete" });
          return;
        }

        setMetadataState({ status: "ready", metadata });
      } catch {
        if (!controller.signal.aborted) setMetadataState({ status: "error", errorKey: "unavailable" });
      }
    }

    void load().finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [clientId, codeChallenge, codeChallengeMethod, connectRequest, redirectUri, responseType, scope]);

  async function approve() {
    if (!user || approvalInFlight.current) return;
    approvalInFlight.current = true;
    setSubmitting(true);
    setSubmitError(false);

    try {
      const { data: { session }, error } = await readBrowserSessionBeforeDeadline();
      if (error) throw error;
      if (session?.user.id !== user.id) {
        retrySession();
        throw new Error("The consent account changed");
      }

      const response = await fetch("/api/connect/authorize/approve", {
        method: "POST",
        headers: {
          authorization: `Bearer ${session.access_token}`,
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

    approvalInFlight.current = false;
    setSubmitError(true);
    setSubmitting(false);
  }

  if (metadataState.status === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background-light px-4 text-slate-900 dark:bg-background-dark dark:text-white">
        <div className="w-full max-w-md rounded-lg border border-red-200 bg-white p-6 text-center shadow-sm dark:border-red-900/60 dark:bg-slate-950">
          <p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-300">
            {copy.errors[metadataState.errorKey]}
          </p>
        </div>
      </main>
    );
  }

  if (authState.status === "delayed") return <AuthSessionRecovery />;
  if (authState.status === "unavailable") return <AuthSessionRecovery onRetry={retrySession} />;

  if (metadataState.status === "loading" || authState.status === "loading") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background-light px-4 text-slate-900 dark:bg-background-dark dark:text-white">
        <ReadPlaceholder label={copy.loading} inline/>
      </main>
    );
  }

  const { metadata } = metadataState;
  const brand = connectAppearance(metadata.clientId, metadata.clientType);
  const cancel = () => declineRedirect(metadata.redirectUri, state);

  if (!user) {
    return <AuthScreen connectRequest={connectRequest} connectBrand={brand}
      onReturn={brand ? cancel : undefined} returnLabel={copy.cancel} />;
  }

  return (
    <TermsGate>
      <main
        className={`${theme.theme} ${brand ? accessStyles.connectPage : ""} flex min-h-screen flex-col gap-[38px] bg-[var(--practice-canvas)] px-6 pb-8 pt-5 sm:gap-[58px] sm:px-8 sm:pt-6`}
        data-colour-mode={brand === "audiofilms" ? undefined : "app"}
        data-connect-brand={brand}
      >
        <header className="flex min-h-9 items-center justify-between gap-4">
          <BrandLogo
            className="shrink-0 text-[length:var(--practice-text-title-sm)] font-normal leading-none tracking-[-0.04em] sm:text-[length:var(--practice-brand-size)]"
            accentClassName="text-[var(--practice-accent)]"
          />
          {!brand && user.email && (
            <p className="min-w-0 break-all text-end text-[length:var(--practice-text-caption)] text-[var(--practice-text-muted)]">
              <bdi>{user.email}</bdi>
            </p>
          )}
        </header>

        <section aria-labelledby="connect-title" className={brand ? accessStyles.connectConsent : "mx-auto flex w-full max-w-[27rem] flex-col gap-7"}>
          {brand && <p className={accessStyles.connectKicker}>{copy.brand}</p>}
          <h1 id="connect-title" className="break-words text-[length:var(--practice-text-title)] font-semibold leading-tight tracking-tight sm:text-[length:var(--practice-text-page)]">
            {formatMessage(copy.title, { name: metadata.displayName })}
          </h1>
          {brand && user.email && <p className={accessStyles.connectAccount}><bdi>{user.email}</bdi></p>}

          <ul className={brand ? accessStyles.connectPermissions : "flex flex-col gap-5"}>
            {metadata.scopes.map(({ id }) => {
              const { Icon, title, description } = permissionDetails(id, metadata.clientId, copy);
              return (
                <li key={id} className="flex items-start gap-3">
                  {!brand && <Icon aria-hidden="true" size={18} strokeWidth={1.75} className="mt-0.5 shrink-0 text-[var(--practice-accent)]" />}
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
              onClick={cancel}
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
