"use client";
import {InterfaceCatalogBoundary} from "@/components/system/InterfaceCatalogBoundary";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AuthSessionRecovery } from "@/components/auth/AuthSessionRecovery";
import { browserSessionWaitMs, readBrowserSession } from "@/lib/auth/browserSession";
import { supabase } from "@/lib/supabaseClient";
import { noteCollectionLogin } from "@/lib/diagnostics/collectionMilestones";
import { takeCollectionLogin } from "@/lib/collections/linkedCollection";
import { publicDestination } from "@/lib/collections/publicDestination";
import { takeConnectLoginResume } from "@/lib/connect/connectLoginResume";

import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import { localizedSection } from "@/lib/i18n/catalog";

function AuthCallbackPageContent() {
  const language = useInterfaceLanguage();
  const router = useRouter();
  const [delayed, setDelayed] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => setDelayed(true), browserSessionWaitMs);
    const handleCallback = async () => {
      let destination = "/?error=auth_failed";
      const params = new URLSearchParams(window.location.search);
      try {
        const fragment = new URLSearchParams(window.location.hash.slice(1));
        if (!params.has("error") && !fragment.has("error")) {
          // detectSessionInUrl owns the one-time PKCE exchange. Wait for that
          // same initialization instead of consuming the code/verifier twice.
          const initialized = await supabase.auth.initialize();
          if (!initialized.error) {
            const { data, error } = await readBrowserSession();
            if (!error && data.session) {
              destination = "/";
              if (active && publicDestination(params.get("collection")) &&
                  (params.has("code") || fragment.has("access_token"))) {
                noteCollectionLogin(data.session.user);
              }
            }
          }
        }
      } catch {
        // Keep provider details and credentials out of URLs and console logs.
      }
      if (active) {
        const connect = takeConnectLoginResume();
        const personal = takeCollectionLogin();
        const resume = connect ?? personal;
        const collection = publicDestination(params.get("collection"));
        router.replace(collection ?? (destination === "/" && params.get("code") && resume ? resume : destination));
      }
    };
    void handleCallback().finally(() => clearTimeout(timer));
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [router]);

  if (delayed) return <AuthSessionRecovery />;

  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="text-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
        <p className="text-slate-600 dark:text-slate-400">{localizedSection("authPages")[language].signingIn}</p>
      </div>
    </div>
  );
}

export default function AuthCallbackPage() {return <InterfaceCatalogBoundary><AuthCallbackPageContent /></InterfaceCatalogBoundary>;}
