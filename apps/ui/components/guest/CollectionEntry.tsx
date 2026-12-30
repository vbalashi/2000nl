"use client";

import { PremiumOffer } from "@/components/billing/PremiumOffer";
import { useCommercialEnabled } from "@/lib/accessPolicyClient";
import { useJourney } from "@/lib/analytics/JourneyProvider";

import actions from "@/components/training/DailyExerciseLimit.module.css";

import theme from "@/components/practice/ui/practiceTheme.module.css";
import Link from "next/link";
import React, { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { recordGuestVisit } from "@/lib/guest/registration";
import { prepareGuestTranslation } from "@/lib/guest/translationPreference";
import { setGuestTimezoneHeader } from "@/lib/admission/client";
import { CollectionResult } from "./CollectionResult";
import { CollectionHome } from "./CollectionHome";
import { CollectionWord, SaveProgress, TopicHeader } from "./CollectionCards";
import { CollectionLibrary } from "./CollectionLibrary";
import { plan, type Topic } from "./CollectionTraining";
import { TrainingCompletion } from "@/components/training/v2/TrainingCompletion";
import { defaultSessionLength } from "@/lib/preferences/sessionLength";
import { publicDestination } from "@/lib/collections/publicDestination";
import { BackLayerScope, runAfterBackLayers, useBackLayer, useBackLayerHistory } from "@/components/navigation/useBackLayer";
import { useCollectionPreviews } from "@/lib/collectionPreview";
import { previewArtUrl } from "@/lib/preview";
import { takeCollectionLogin } from "@/lib/diagnostics/collectionMilestones";
import { BrandLogo } from "@/components/BrandLogo";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { readBrowserSessionBeforeDeadline } from "@/lib/auth/browserSession";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { useInterfaceLanguage } from "@/lib/i18n/useInterfaceLanguage";
import { CollectionAlternatives } from "./CollectionAlternatives";
import { CollectionContinuation, collectionEvent } from "./CollectionContinuation";

const CollectionGames = React.lazy(() => import("./CollectionGames").then(m=>({default:m.CollectionGames})));

const saveKey = "collection:save";
const premiumKey = "collection:premium";
function pending(slug: string, key: typeof saveKey | typeof premiumKey) {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || "null");
    return value?.slug === slug && value.until > Date.now();
  } catch { return false; }
}
export function hasPendingCollectionAction(slug: string) {
  return pending(slug, saveKey) || pending(slug, premiumKey);
}

function intent(slug?: string, key: typeof saveKey | typeof premiumKey = saveKey) {
  try {
    // Older tabs also understand the save key. Never store an upgrade under it.
    sessionStorage.removeItem(saveKey);
    sessionStorage.removeItem(premiumKey);
    if (slug) sessionStorage.setItem(key, JSON.stringify({ slug, until: Date.now() + 30 * 60_000 }));
  } catch { /* Explicit actions remain available after login. */ }
}
type View = "home" | "run" | "result" | "complete" | "prompt" | "all" | "started";
type Action = "load" | "start" | "reveal" | "save" | number;


export function CollectionEntry({ slug, userId, children, homeFallback }: { homeFallback?: ReactNode; slug: string; userId?: string; children?: ReactNode }) {
  const isHome = Boolean(homeFallback);
  const journey = useJourney();
  const language = useInterfaceLanguage();
  const { features: { guestCollection: copy, libraryOrganization }, ui } = getInterfaceCatalog(language);
  const [topic, setTopic] = useState<Topic>();
  useBackLayerHistory();
  const [view, setView] = useState<View>("home");
  const playing = view === "run" || view === "complete";
  const commercial = useCommercialEnabled();
  const [offer, setOffer] = useState(false);
  const [overlay, setOverlay] = useState<"games" | "login" | "premium" | null>(null);
  const games = overlay === "games";
  const login = overlay === "login" || overlay === "premium";
  const words = view === "all" || view === "started";
  const [resume, setResume] = useState(false);
  const previews = useCollectionPreviews();
  const preview = previews.find(item => item.slug === (topic?.slug ?? slug));

  const [dismissed,setDismissed] = useState(false);
  const [answer, setAnswer] = useState<{ id: string; completed: number }>();
  const revealed = !!answer && answer.id === topic?.card?.id && answer.completed === topic.completed;
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const opened = useRef(false);

  const closeAccess = useCallback(() => {
    collectionEvent("closed");
    prepareGuestTranslation(slug);
    setTopic(undefined);
    setView("home");
    setAnswer(undefined);
    setOverlay("login");
  }, [slug]);

  const run = useCallback(async (action: Action, prior?: Topic) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailed(false);
    try {
      const headers = new Headers();
      if (userId) {
        const { data, error } = await readBrowserSessionBeforeDeadline();
        if (error || data.session?.user.id !== userId) throw new Error();
        headers.set("Authorization", "Bearer " + data.session.access_token);
        if (action === "save") setGuestTimezoneHeader(headers);
      }
      const url = "/api/" + (userId ? "collections/" : "guest/") + slug;
      const body = typeof action === "number" && prior?.card
        ? { step: prior.completed + 1, rating: action, cardId: prior.card.id }
        : action === "save" ? {} : null;
      if (!userId && body) journey.attach(headers);
      if (body) headers.set("Content-Type", "application/json");
      const options = { headers, signal: controller.signal, cache: "no-store" as const };
      const endpoint = !userId && action === "load" ? url + "?catalog=1" : url;
      let response = await fetch(endpoint, body ? { ...options, method: "POST", body: JSON.stringify(body) } : options);
      const conflict = response.status === 409 && !userId;
      // Status-only paths must release the response stream. Waiting for the
      // payload here would delay sign-in when the guest service is unavailable.
      if (conflict) {
        void response.body?.cancel().catch(() => {});
        response = await fetch(url, options);
      }
      if (!response.ok) void response.body?.cancel().catch(() => {});
      if (controller.signal.aborted) return;
      if (!userId && ([401, 403, 503].includes(response.status) || (isHome && response.status === 404))) {
        closeAccess();
        return;
      }
      if (!response.ok) throw new Error();
      const value = await response.json();
      if (controller.signal.aborted) return;
      if (action === "save") {
        intent();
        setResume(Boolean(prior?.completed));
        setTopic(prior && {...prior,gameCompleted:0});
        return;
      }
      const next: Topic = value;
      if (!userId) {
        next.slug ??= slug;
        if (prior && !next.collections) next.collections = prior.collections;
      }
      if (userId && pending(slug, premiumKey)) {
        intent();
        // An authenticated daily allowance exists only on the Free tier.
        // Leave the separate progress import choice intact after dismissal.
        if (next.collectionId && next.allowance) setOffer(true);
      }
      if (userId && (next.completed || next.gameCompleted) && pending(slug, saveKey)) {
        // The account may have changed while the guest was signing in.
        const session = await readBrowserSessionBeforeDeadline();
        if (controller.signal.aborted) return;
        if (session.error || session.data.session?.user.id !== userId) throw new Error();
        headers.set("Authorization", "Bearer " + session.data.session.access_token);
        setGuestTimezoneHeader(headers);
        const receipt = await fetch(url, {...options, method:"POST"});
        if (!receipt.ok) throw new Error();
        if (controller.signal.aborted) return;
        intent();
        setResume(Boolean(next.completed));
        next.gameCompleted = 0;
      }
      if (!opened.current) {
        opened.current = true;
        const milestone = userId ? takeCollectionLogin() : next.completed ? "returned" : "opened";
        collectionEvent(milestone, slug);
        if (!userId) {
          recordGuestVisit(response.headers.get("date"));
          journey.report({ event: "guest_opened" });
        } else if (milestone !== "account_opened") journey.report({ event: "guest_signin_completed" });
      }
      if (!conflict && typeof action === "number" && [1, 5].includes(next.completed)) {
        collectionEvent(next.completed === 1 ? "first_step" : "fifth_step", slug);
      }
      setTopic(next);
      if (action === "reveal" && prior?.card && prior.card.id === next.card?.id && prior.completed === next.completed) {
        setAnswer({ id: next.card.id, completed: next.completed });
      } else {
        // Rechecking access on focus must not flip the same answer back over.
        setAnswer(last => action === "load" && last && last.id === next.card?.id &&
          last.completed === next.completed ? last : undefined);
      }
      const endOfSet = next.card && next.startedToday && next.startedToday % defaultSessionLength === 0;
      if (action === "start") {
        if (next.card) journey.report({ event: "guest_training_started" });
        setView(next.card ? "run" : "result");
      } else if (!conflict && typeof action === "number") {
        if (!next.card) setView("result");
        else if (next.completed === 5) setView("prompt");
        else setView(endOfSet ? "complete" : "run");
      } else {
        setView(current => {
          if (current === "result" && next.card) return "home";
          if ((current === "prompt" || current === "run") && !next.card) return "result";
          if (current === "prompt" && next.completed !== 5) return "run";
          if (current === "complete" && !endOfSet) return "home";
          return current;
        });
      }
    } catch {
      if (!controller.signal.aborted) {
        if (!userId) journey.report({ event: "guest_load_failed" });
        setFailed(true);
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }, [slug, userId, closeAccess, journey, isHome]);

  useEffect(() => {
    if (login || games) return;
    void run("load");
    const refresh = () => { if (!document.hidden) void run("load"); };
    if (!userId) {
      window.addEventListener("focus", refresh);
      document.addEventListener("visibilitychange", refresh);
    }
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      request.current?.abort();
      request.current = null;
    };
  }, [run, userId, login, games, slug]);

  const home = () => {
    setView("home");
    setAnswer(undefined);
    void run("load");
  };
  const openGames = () => { journey.click("games"); setOverlay("games"); };
  const closeOverlay = () => {
    // The load effect disables navigation on return. Mark it busy in this same
    // render so LibraryFrame cannot focus a button just before it is disabled.
    setBusy(true);
    setOverlay(null);
  };
  const openWords = (startedOnly: boolean) => {
    journey.click(startedOnly ? "progress" : "library");
    setView(startedOnly ? "started" : "all");
  };
  useEffect(() => {
    if (!userId && view === "prompt") journey.report({ event: "guest_prompt_shown" });
  }, [journey, userId, view]);
  useEffect(() => {
    if (!userId && login && topic) journey.report({ event: "guest_signin_opened" });
  }, [journey, userId, login, topic]);
  useEffect(() => {
    if (userId && offer && commercial) journey.report({ event: "guest_premium_opened" });
  }, [journey, userId, offer, commercial]);
  // TrainingSessionChrome owns Back while a real card is visible. The
  // full-screen prompt, results and library replace it, never stack on it.
  // Keep the Library step under games and sign-in, even while its details are hidden.
  const ownsBack = words || (!overlay && (view === "complete" || view === "result"));
  useBackLayer(ownsBack, () => { if (!busy) home(); });
  useBackLayer(view === "prompt" && !login, () => { journey.click("prompt_back"); setView("run"); });
  useEffect(() => {
    if (!topic?.allowance || userId || login || games) return;
    const timer = window.setTimeout(() => void run("load"),
      Math.min(86_400_000, Math.max(1000, Date.parse(topic.allowance.resetsAt) - Date.now() + 100)));
    return () => clearTimeout(timer);
  }, [topic, userId, login, games, run]);

  useBackLayer(games, closeOverlay);
  const signIn = useCallback(() => {
    journey.click("sign_in");
    intent();
    prepareGuestTranslation(slug);
    setOverlay("login");
  }, [slug, journey]);
  const upgrade = () => {
    prepareGuestTranslation(slug);
    intent(slug, premiumKey);
    setOverlay("premium");
  };
  const saveAndSignIn = () => {
    journey.click(view === "prompt" ? "prompt_save" :
      view === "result" && topic?.allowance?.remaining === 0 ? "limit_save" : "save_progress");
    prepareGuestTranslation(slug);
    intent(topic?.completed || topic?.gameCompleted ? slug : undefined);
    if (view === "prompt") setView("run");
    setOverlay("login");
  };
  const art = preview && previewArtUrl(preview);
  const returnLabel = words ? libraryOrganization.back + " · " + ui.navigation.library :
    view === "result" ? libraryOrganization.back : undefined;
  if (homeFallback && login && !topic) return homeFallback;
  const loginSlug = login && isHome && !hasPendingCollectionAction(slug) ? undefined : slug;
  const signInScreen = login && <AuthScreen collectionSlug={loginSlug} premium={overlay === "premium"} art={art} returnLabel={returnLabel}
    header={topic ? <TopicHeader topic={topic}/> : preview &&
      <header className="py-4 font-medium" lang={preview.language} dir="auto">{preview.title}</header>}
    onReturn={topic ? () => { journey.click("login_back"); intent(); prepareGuestTranslation(); closeOverlay(); } : undefined} />;
  if (login && (!words || !topic || failed)) return signInScreen;
  if (failed || !topic) return <main className={theme.theme + " flex min-h-dvh items-center justify-center bg-[var(--practice-canvas)] text-[var(--practice-text)]"} data-colour-mode="app">
    <div className="flex w-full max-w-lg flex-col justify-center gap-5 px-5 text-center">
    <BrandLogo/>
    {failed ? <>
      <p role="alert">{ui.trainingOverview.sourceUnavailable}</p>
      <CollectionAlternatives language={language} signedIn={Boolean(userId)} />
      <button className={actions.secondary} onClick={() => void run("load")}>{ui.trainingOverview.retry}</button>
      {!userId && <button className={actions.primary} onClick={signIn}>{copy.signIn}</button>}
      <Link prefetch={false} className="underline" href="/">{ui.builder.cancel}</Link>
    </> : <p role="status">{ui.trainingOverview.loading}</p>}
    </div>
  </main>;
  if (userId && topic.collectionId) {
    if (offer && commercial) return <PremiumOffer language={language} entry="training" onDismiss={() => setOffer(false)} />;
    if ((topic.completed || topic.gameCompleted) && !resume && !dismissed) return <SaveProgress signedIn busy={busy} topic={{...topic,art}}
      login={()=>void run("save",topic)} skip={()=>setDismissed(true)}/>;
    return <CollectionContinuation.Provider value={{ listId: topic.collectionId, title: topic.title, language: topic.language,
      slug, resume, count:topic.count,level:topic.level,art }}>
      {children}
    </CollectionContinuation.Provider>;
  }
  const gameScreen = games && <React.Suspense fallback={<p role="status">{ui.trainingOverview.loading}</p>}>
    <CollectionGames title={topic.title} slug={slug} close={closeOverlay} login={closeAccess} returnLabel={returnLabel}/>
  </React.Suspense>;
  if (games && !words) return gameScreen;
  if (view === "prompt") return <SaveProgress topic={{...topic,art}} skip={() => { journey.click("prompt_continue"); setView("run"); }} login={saveAndSignIn}/>;
  if (view === "result") return <CollectionResult topic={{...topic,art}} home={home}
    openWords={() => openWords(false)} openGames={openGames} upgrade={upgrade} saveAndSignIn={saveAndSignIn}/>;
  function select(next: string) {
    if (next === topic?.slug) return home();
    const destination = publicDestination(next);
    if (destination) {
      journey.click("change_collection");
      runAfterBackLayers(() => window.location.assign(destination));
    }
  }
  const start = () => {
    journey.click(view === "complete" ? "another_set" : "start");
    void run("start", topic);
  };
  const content = words ? (
    <CollectionLibrary topic={topic} startedOnly={view === "started"} close={home}
      login={saveAndSignIn} onClosed={closeAccess}/>
  ) : playing && topic.card ? (
    view === "complete" ? (
      <TrainingCompletion interfaceLanguage={language} completedCount={defaultSessionLength}
        onExit={home} onRestart={start} pending={busy} sessionSize={plan(topic).total}/>
    ) : (
      <CollectionWord topic={topic} card={topic.card} revealed={revealed} busy={busy}
        close={() => { journey.click("exit_training"); home(); }}
        advance={() => {
          journey.click(revealed ? "learn" : "show_answer");
          void run(revealed ? 0 : "reveal", topic);
        }}/>
    )
  ) : null;
  const frame = <CollectionHome topic={{...topic,art}} busy={busy} start={start} login={signIn} upgrade={upgrade}
    games={topic.gamesAvailable ? openGames : undefined} immersive={playing}
    collections={topic.collections ?? []} onSelect={select}
    onWords={openWords}>
    {content}
  </CollectionHome>;
  if (!words) return frame;
  return <>
    <LibraryFrame covered={Boolean(overlay)} busy={busy}>{frame}</LibraryFrame>
    {signInScreen}
    {gameScreen}
  </>;
}

// Keep the selected meaning, filter and scroll in the live collection only.
// Its normal refresh still removes withdrawn meanings when the user returns.
function LibraryFrame({covered, busy, children}: {covered:boolean; busy:boolean; children:ReactNode}) {
  const opener = useRef<HTMLElement | null>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (covered) {
      returning.current = true;
      return;
    }
    if (!returning.current || busy) return;
    const frame = requestAnimationFrame(() => {
      returning.current = false;
      if (document.activeElement === document.body) opener.current?.focus({preventScroll:true});
    });
    return () => cancelAnimationFrame(frame);
  }, [covered, busy]);
  return <div hidden={covered} className={covered ? undefined : "contents"} onClickCapture={event => {
    // Touch activation need not focus the button.
    if (event.target instanceof Element) opener.current = event.target.closest("button");
  }}>
    <BackLayerScope enabled={!covered}>{children}</BackLayerScope>
  </div>;
}
