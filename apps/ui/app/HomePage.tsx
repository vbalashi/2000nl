"use client";
import { AppInstallProvider } from "@/components/system/AppInstall";
import { GuestInterfaceLanguageBoundary } from "@/lib/i18n/GuestInterfaceLanguageBoundary";
import { finishGuestVisit, forgetGuestRegistration, pendingGuestRegistration } from "@/lib/guest/registration";
import { clearGuestTranslation, guestTranslationIntent } from "@/lib/guest/translationPreference";
import { ensureInterfaceLanguage } from "@/lib/i18n/clientSnapshot";
import { TermsGate } from "@/components/legal/ManagedTerms";
import { requestAdmission } from "@/lib/admission/client";
import type { AdmissionState } from "@/lib/admission/contract";
import { PendingAdmission } from "@/components/admission/PendingAdmission";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { browserSessionWaitMs, readBrowserSession } from "@/lib/auth/browserSession";
import { supabase } from "@/lib/supabaseClient";
import { AuthSessionRecovery } from "@/components/auth/AuthSessionRecovery";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { rememberIntroduction } from "@/components/guest/GuestIntroduction";
import { CollectionEntry, hasPendingCollectionAction } from "@/components/guest/CollectionEntry";
import { TrainingLibraryShell } from "@/components/navigation/TrainingLibraryShell";
import { TrainingBootstrapShell } from "@/components/training/pilot/TrainingBootstrapShell";
import {
  detectOnboardingLanguage,
  getStoredOnboardingLanguage,
  isOnboardingLanguage,
  setOnboardingLanguage,
  type OnboardingLanguage,
} from "@/lib/onboardingI18n";
import { fetchUserPreferences } from "@/lib/trainingService";
import {
  createTrainingTransitionId,
  measureTrainingTransitionStage,
  recordTrainingTransitionTiming,
} from "@/lib/training/trainingTransitionTiming";
import type { TrainingStartupSnapshot } from "@/lib/training/trainingStartupSnapshot";

import {readAcceptJournal,tabAcceptStore} from '@/lib/collections/sharing/acceptJournal';
import {forgetShareInvitation,readPendingShareInvitation,rememberAccountSharePreview,readAccountSharePreview,forgetAccountSharePreview} from '@/lib/collections/sharing/shareInvitationIntake';
type HomeProps = {
  invitationCode?: string | null;
  publicLinks?: ReactNode;
  collectionSlug?: string;
  guestHomeSlug?: string;
};

function isAccountLink() {
  const params = new URLSearchParams(window.location.search);
  return params.has("destination") || params.has("error");
}

export default function HomePage(props: HomeProps = {}) {
  return <AppInstallProvider><HomePageContent {...props} /></AppInstallProvider>;
}

function HomePageContent({invitationCode, publicLinks, collectionSlug, guestHomeSlug}: HomeProps) {
  const [continuation, setContinuation] = useState<string>();
  const [admission, setAdmission] = useState<AdmissionState | null>(null);
  const [pendingInvitation,setPendingInvitation]=useState<string|null>(process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED==='true'?invitationCode??null:null);
  useEffect(()=>{if(collectionSlug||process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED!=='true')return;try{setPendingInvitation(invitationCode===undefined?readPendingShareInvitation(window.sessionStorage):invitationCode);}catch{}},[invitationCode,collectionSlug]);
  const [intakeOwner,setIntakeOwner]=useState<string|null>(null);
  const [recoveredInvitation,setRecoveredInvitation]=useState<{userId:string;code:string}|null>(null);
  const [user, setUser] = useState<User | null>(null);
  const clearInvitation=useCallback(()=>{setPendingInvitation(null);setIntakeOwner(null);setRecoveredInvitation(null);try{forgetShareInvitation(window.sessionStorage);if(user)forgetAccountSharePreview(window.sessionStorage,user.id);}catch{}},[user]);
  useEffect(()=>{if(collectionSlug||!user||process.env.NEXT_PUBLIC_COLLECTION_SHARING_ENABLED!=='true'){setRecoveredInvitation(null);return;}const pending=readAcceptJournal(tabAcceptStore(),user.id);let code=pending?.command.action==='accept'?pending.command.code:null;try{if(invitationCode===null)forgetAccountSharePreview(window.sessionStorage,user.id);if(!pendingInvitation&&invitationCode!==null)code??=readAccountSharePreview(window.sessionStorage,user.id);}catch{}setRecoveredInvitation(code?{userId:user.id,code}:null);},[user,pendingInvitation,invitationCode,collectionSlug]);
  useEffect(()=>{if(user&&pendingInvitation&&!intakeOwner){setIntakeOwner(user.id);try{rememberAccountSharePreview(window.sessionStorage,user.id,pendingInvitation);forgetShareInvitation(window.sessionStorage);}catch{}}},[user,pendingInvitation,intakeOwner]);
  const [bootstrapStatus, setBootstrapStatus] = useState<
    "loading" | "long-running" | "auth-delayed" | "error" | "ready"
  >("loading");
  const [activeTransitionId, setActiveTransitionId] = useState(
    createTrainingTransitionId,
  );
  const [interfaceLanguage, setInterfaceLanguage] =
    useState<OnboardingLanguage>("en");
  const [interfaceLanguageReady, setInterfaceLanguageReady] = useState(false);
  const [browserLanguageResolved, setBrowserLanguageResolved] = useState(false);
  const [startupSnapshot, setStartupSnapshot] =
    useState<TrainingStartupSnapshot | null>(null);
  const initialTransitionIdRef = useRef(activeTransitionId);
  const authDeadlineRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const currentUserIdRef = useRef<string | null>(null);
  const requestedUserIdRef = useRef<string | null | undefined>(undefined);
  const bootstrapRequestRef = useRef(0);

  const loadSession = useCallback((transitionId: string) => {
    const requestId = bootstrapRequestRef.current + 1;
    bootstrapRequestRef.current = requestId;
    requestedUserIdRef.current = undefined;
    setActiveTransitionId(transitionId);
    setBootstrapStatus("loading");
    setAdmission(null);
    clearTimeout(authDeadlineRef.current);
    const authDeadline = setTimeout(() => {
      if (bootstrapRequestRef.current === requestId) setBootstrapStatus("auth-delayed");
    }, browserSessionWaitMs);
    authDeadlineRef.current = authDeadline;
    void measureTrainingTransitionStage(
      transitionId,
      "auth.session",
      readBrowserSession,
      ({ data }) => (data?.session?.user ? "authenticated" : "anonymous"),
    )
      .finally(() => clearTimeout(authDeadline))
      .then(async ({ data, error }) => {
        if (error) throw error;
        if (bootstrapRequestRef.current !== requestId) return;
        const authenticatedUser = data?.session?.user ?? null;
        requestedUserIdRef.current = authenticatedUser?.id ?? null;
        if (!authenticatedUser) {
          setContinuation(undefined);
          currentUserIdRef.current = null;
          setUser(null);
          setStartupSnapshot(null);
          setBootstrapStatus("ready");
          return;
        }

        rememberIntroduction();
        // An OTP can complete in place, without visiting the collection callback URL.
        const homeSlug = isAccountLink() ? undefined : guestHomeSlug;
        const slug = collectionSlug ?? homeSlug;
        const resume = homeSlug && hasPendingCollectionAction(homeSlug) ? homeSlug : undefined;
        const access = await requestAdmission(data.session?.access_token ?? "", guestTranslationIntent(slug));
        if (bootstrapRequestRef.current !== requestId) return;
        setAdmission(access);
        if (access.status !== "approved") {
          currentUserIdRef.current = authenticatedUser.id; setUser(authenticatedUser); setStartupSnapshot(null); setBootstrapStatus("ready"); return;
        }
        const pending = slug
          ? pendingGuestRegistration(authenticatedUser.id, slug, access.guestRegistration)
          : undefined;
        setContinuation(resume ?? pending?.slug);
        finishGuestVisit();
        clearGuestTranslation();
        const browserLanguage = getStoredOnboardingLanguage();
        const preferences = await measureTrainingTransitionStage(
          transitionId,
          "training.preferences",
          () => fetchUserPreferences(authenticatedUser.id),
        );
        if (bootstrapRequestRef.current !== requestId) return;
        const rawAccountLanguage = preferences.preferences.onboardingLanguage;
        const accountLanguage = isOnboardingLanguage(rawAccountLanguage)
          ? rawAccountLanguage
          : null;
        const resolvedLanguage =
          accountLanguage ??
          (collectionSlug || pending ? null : browserLanguage) ??
          detectOnboardingLanguage();
        await ensureInterfaceLanguage(resolvedLanguage);
        if (bootstrapRequestRef.current !== requestId) return;
        setOnboardingLanguage(resolvedLanguage);
        setInterfaceLanguage(resolvedLanguage);
        setInterfaceLanguageReady(true);
        setStartupSnapshot({
          transitionId,
          interfaceLanguage: resolvedLanguage,
          guestRegistration: pending?.registration,
          preferences,
        });
        currentUserIdRef.current = authenticatedUser.id;
        setUser(authenticatedUser);
        setBootstrapStatus("ready");
      })
      .catch(() => {
        if (bootstrapRequestRef.current !== requestId) return;
        setBootstrapStatus("error");
      });
  }, [collectionSlug, guestHomeSlug]);

  useEffect(() => {
    const storedLanguage = getStoredOnboardingLanguage();
    const initialLanguage = storedLanguage ?? detectOnboardingLanguage();
    setInterfaceLanguage(initialLanguage);
    // A global browser-language guess is not account-specific. Keep this
    // first frame language-neutral unless it is backed by a saved hint; the
    // accessible progress label remains available until account preferences
    // become authoritative.
    setInterfaceLanguageReady(Boolean(storedLanguage));
    setBrowserLanguageResolved(true);
    recordTrainingTransitionTiming({
      transitionId: activeTransitionId,
      stage: "training.interface-language",
      durationMs: 0,
      outcome: storedLanguage ? `local-${storedLanguage}` : "local-missing",
    });
  }, [activeTransitionId]);

  useEffect(() => {
    if (bootstrapStatus !== "loading") return;
    const timeout = window.setTimeout(() => {
      setBootstrapStatus((current) =>
        current === "loading" ? "long-running" : current,
      );
    }, 8_000);
    return () => window.clearTimeout(timeout);
  }, [bootstrapStatus]);

  useEffect(() => {
    if (!browserLanguageResolved) return;
    loadSession(initialTransitionIdRef.current);

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      // getSession() above owns the initial read. Supabase also emits the same
      // state when the listener is registered; treating that as a change would
      // duplicate or repeatedly restart bootstrap.
      if (event === "INITIAL_SESSION") return;
      const nextUserId = session?.user?.id ?? null;
      const previousUserId = currentUserIdRef.current ?? requestedUserIdRef.current;
      if (previousUserId && previousUserId !== nextUserId) {
        clearGuestTranslation();
        forgetGuestRegistration();
      }
      if (requestedUserIdRef.current === undefined) {
        loadSession(createTrainingTransitionId());
        return;
      }
      const knownUserId =
        requestedUserIdRef.current ?? currentUserIdRef.current;
      if (nextUserId === knownUserId) return;
      loadSession(createTrainingTransitionId());
    });

    return () => {
      subscription?.subscription.unsubscribe();
      bootstrapRequestRef.current += 1;
      clearTimeout(authDeadlineRef.current);
    };
  }, [browserLanguageResolved, loadSession]);

  if (bootstrapStatus === "auth-delayed") return <AuthSessionRecovery />;

  if (bootstrapStatus !== "ready") {
    return (<>
      <TrainingBootstrapShell
        interfaceLanguage={interfaceLanguage}
        interfaceLanguageReady={interfaceLanguageReady}
        status={bootstrapStatus}
        onRetry={() => loadSession(createTrainingTransitionId())}
      />
      {publicLinks}
    </>);
  }

  if (user && admission && admission.status !== "approved") return <PendingAdmission state={admission} language={interfaceLanguage} onRetry={() => loadSession(createTrainingTransitionId())} onSignOut={() => { void supabase.auth.signOut().then(() => loadSession(createTrainingTransitionId())); }} />;

  if (!user || !startupSnapshot) {
    const needsAccount = pendingInvitation || isAccountLink();
    const guestSlug = collectionSlug ?? (needsAccount ? undefined : guestHomeSlug);
    const auth = <AuthScreen footer={publicLinks} />;
    return guestSlug
      ? <GuestInterfaceLanguageBoundary>
          <CollectionEntry key={guestSlug} slug={guestSlug} homeFallback={collectionSlug ? undefined : auth} />
        </GuestInterfaceLanguageBoundary>
      : auth;
  }

  const shell = (
      <TrainingLibraryShell
        key={user.id}
        user={user}
        startupSnapshot={startupSnapshot}
        invitationCode={collectionSlug ? null : recoveredInvitation?.userId===user.id?recoveredInvitation.code:intakeOwner===user.id?pendingInvitation:null}
        onInvitationConsumed={clearInvitation}
      />
  );
  const accountSlug = collectionSlug ?? continuation;
  return <TermsGate>{accountSlug
    ? <CollectionEntry key={user.id} slug={accountSlug} userId={user.id}>{shell}</CollectionEntry>
    : shell}</TermsGate>;
}
