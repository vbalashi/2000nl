"use client";

import React from "react";
import { Smartphone } from "lucide-react";
import practiceTheme from "@/components/practice/ui/practiceTheme.module.css";
import { MaintenanceOrReleaseBanner } from "@/components/maintenance/MaintenanceNotice";
import { BrandLogo } from "@/components/BrandLogo";
import { AppDestinationNav, appDestinationLabel } from "./AppDestinationNav";
import { AppUtilityNav, type AppUtilityNavProps } from "./AppUtilityNav";
import type { AppDestination } from "./appDestination";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { getUiMessages, formatUiMessage } from "@/lib/uiMessages";
import type { ThemePreference } from "@/lib/training/useTrainingPreferences";
import styles from "./AppFrame.module.css";
import { useAssistantSheet } from "./useAssistantSheet";

export type AppFrameProps = {
  activeDestination: AppDestination;
  interfaceLanguage: OnboardingLanguage;
  themePreference: ThemePreference;
  settingsActive?: boolean;
  navigationDisabled?: boolean;
  utilitiesDisabled?: boolean;
  blockedByOverlay?: boolean;
  /** Active practice session: on narrow screens the app chrome steps aside. */
  immersive?: boolean;
  onNavigate: (destination: AppDestination) => void;
  onCycleTheme: AppUtilityNavProps["onCycleTheme"];
  onOpenSettings: AppUtilityNavProps["onOpenSettings"];
  children: React.ReactNode;
  learningLanguage?: React.ReactNode;
  diagnostics?: React.ReactNode;
  assistantPanel?: React.ReactNode;
  assistantOpen?: boolean;
  trainingAssistant?: boolean;
  onCloseAssistant?: () => void;
  className?: string;
};

type AppHeaderProps = Omit<AppFrameProps, "children" | "assistantPanel" | "assistantOpen" | "trainingAssistant" | "onCloseAssistant" | "diagnostics" | "className" | "immersive" | "blockedByOverlay">;

const primaryDestination = (destination: AppDestination) =>
  destination === "training" || destination === "library" || destination === "statistics"
    ? destination
    : null;

function AppHeader({
  learningLanguage,
  activeDestination,
  interfaceLanguage,
  themePreference,
  settingsActive = false,
  navigationDisabled = false,
  utilitiesDisabled = false,
  onNavigate,
  onCycleTheme,
  onOpenSettings,
}: AppHeaderProps) {
  return (
    <header
      className={styles.header}
      data-testid="app-header"
      data-app-header="true"
    >
      <div className={styles.brandGroup}>
      <button type="button" className={styles.brandLink}
        aria-label={formatUiMessage(getUiMessages(interfaceLanguage).navigation.appLabel,{destination:appDestinationLabel(interfaceLanguage,"training")})}
        disabled={navigationDisabled} onClick={() => onNavigate("training")}>
        <BrandLogo as="span" className={styles.brand} accentClassName={styles.brandAccent} />
      </button>
      {learningLanguage}
      </div>
      <div className={styles.desktopNav} data-app-primary-navigation="desktop">
        <AppDestinationNav
          active={
            activeDestination === "training" ||
            activeDestination === "library" ||
            activeDestination === "statistics"
              ? activeDestination
              : null
          }
          interfaceLanguage={interfaceLanguage}
          disabled={navigationDisabled}
          onNavigate={onNavigate}
        />
      </div>
      <div className={styles.utilities}>
        <AppUtilityNav
          interfaceLanguage={interfaceLanguage}
          themePreference={themePreference}
          disabled={utilitiesDisabled}
          settingsActive={settingsActive}
          onCycleTheme={onCycleTheme}
          onOpenSettings={onOpenSettings}
        />
      </div>
    </header>
  );
}

export function AppFrame({
  className,
  children,
  diagnostics,
  assistantPanel,
  assistantOpen = false,
  trainingAssistant = false,
  onCloseAssistant,
  immersive = false,
  blockedByOverlay = false,
  ...headerProps
}: AppFrameProps) {
  const panelRef = React.useRef<HTMLDivElement>(null);
  const mainRef = React.useRef<HTMLElement>(null);
  const workspaceRef = React.useRef<HTMLDivElement>(null);
  const sheetGrip = useAssistantSheet(workspaceRef, panelRef, trainingAssistant, onCloseAssistant);
  React.useLayoutEffect(() => {
    panelRef.current?.toggleAttribute("inert", !assistantOpen);
    if (assistantOpen) {
      const target = panelRef.current?.querySelector<HTMLButtonElement>("[data-card-header-close]") ?? panelRef.current;
      target?.focus({ preventScroll: true });
    }
  }, [assistantOpen]);
  React.useLayoutEffect(() => {
    const main = mainRef.current;
    const narrow = matchMedia("(max-width: 700px)");
    const trainingBody = trainingAssistant ? main?.querySelector("[data-training-session-body]") : null;
    const background = trainingBody ?? main;
    const update = () => background?.toggleAttribute("inert", assistantOpen && narrow.matches);
    update();
    narrow.addEventListener?.("change", update);
    return () => {
      narrow.removeEventListener?.("change", update);
      background?.removeAttribute("inert");
    };
  }, [assistantOpen, trainingAssistant]);
  const [keyboardOpen, setKeyboardOpen] = React.useState(false);
  const [landscapePhone, setLandscapePhone] = React.useState(false);
  const frameRef = React.useRef<HTMLDivElement>(null);
  const gameFocus = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    const frame = frameRef.current;
    const focused = document.activeElement;
    if (landscapePhone && focused instanceof HTMLElement && frame?.contains(focused) && focused.closest("[data-game-session]")) {
      gameFocus.current = focused;
    }
    frame?.toggleAttribute("inert", blockedByOverlay || landscapePhone);
    if (!landscapePhone) {
      const previous = gameFocus.current;
      gameFocus.current = null;
      if (!blockedByOverlay && previous && frame?.contains(previous) && document.activeElement === document.body) {
        previous.focus({ preventScroll: true });
      }
    }
  }, [blockedByOverlay, landscapePhone]);
  React.useEffect(() => {
    const orientation = screen.orientation;
    const update = () => {
      const phone = Math.min(screen.width, screen.height) < 600 && matchMedia("(pointer: coarse)").matches;
      const landscape = (orientation?.type ? orientation.type.startsWith("landscape") : Math.abs(window.orientation) === 90) && window.innerWidth > window.innerHeight;
      setLandscapePhone(phone && landscape);
    };
    update();
    orientation?.addEventListener("change", update);
    window.addEventListener("orientationchange", update);
    window.addEventListener("resize", update);
    return () => { orientation?.removeEventListener("change", update); window.removeEventListener("orientationchange", update); window.removeEventListener("resize", update); };
  }, []);
  React.useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const editable = document.activeElement?.matches('input, textarea, [contenteditable="true"]');
      setKeyboardOpen(!!editable && viewport.scale === 1 && viewport.height < window.innerHeight - 100);
    };
    const focusout = () => queueMicrotask(update);
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", focusout);
    update();
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", focusout);
    };
  }, []);
  const onNavigate = (destination: AppDestination) => {
    headerProps.onNavigate(destination);
  };
  return (
    <>
    <div
      className={`${styles.frame}${className ? ` ${className}` : ""}`}
      ref={frameRef}
      aria-hidden={landscapePhone || undefined}
      data-app-frame="true"
      data-keyboard-open={keyboardOpen ? "true" : undefined}
      data-immersive={immersive ? "true" : undefined}
      data-training-assistant={trainingAssistant || undefined}
      onKeyDown={event => {
        if (assistantOpen && !blockedByOverlay &&
            event.key === "Escape" && !event.nativeEvent.isComposing && !event.defaultPrevented &&
            event.target instanceof Element && !event.target.closest("dialog[open]") && !panelRef.current?.contains(event.target)) {
          onCloseAssistant?.();
        }
      }}
    >
      {diagnostics}
      <AppHeader
        {...headerProps}
        onNavigate={onNavigate}
      />
      <div className={`${practiceTheme.theme} ${styles.releaseSurface}`} data-colour-mode="app">
        <MaintenanceOrReleaseBanner language={headerProps.interfaceLanguage} />
      </div>
      <div className={styles.workspace} ref={workspaceRef}>
        <main className={styles.content} ref={mainRef}>{children}</main>
        <div id="global-assistant-panel" ref={panelRef} tabIndex={-1}
          aria-hidden={!assistantOpen || undefined} data-open={assistantOpen}
          data-global-assistant="" data-colour-mode="app"
          data-training-hotkeys-suspended={assistantOpen || undefined}
          className={`${practiceTheme.theme} ${styles.assistantPane}`}>
          <div className={styles.assistantPaneInner}>
            <div className={styles.assistantGrip} data-assistant-sheet-grip="" aria-hidden="true" {...sheetGrip}><span /></div>
            <div className={styles.assistantPaneBody}>{assistantPanel}</div>
          </div>
        </div>
      </div>
      <div className={styles.tabBar} data-app-mobile-navigation="tabs">
        <AppDestinationNav
          variant="tabs"
          active={primaryDestination(headerProps.activeDestination)}
          interfaceLanguage={headerProps.interfaceLanguage}
          disabled={headerProps.navigationDisabled}
          onNavigate={onNavigate}
        />
      </div>
    </div>
    {landscapePhone && <div className={`${practiceTheme.theme} ${styles.portraitPrompt}`} data-colour-mode="app" role="alert"><Smartphone aria-hidden="true" /><span>{getUiMessages(headerProps.interfaceLanguage).navigation.portraitRequired}</span></div>}
    </>
  );
}
