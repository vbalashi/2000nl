"use client";
import { localizedSection } from "@/lib/i18n/catalog";

import React from "react";
import { useReleaseUpdates } from "@/components/releases/AppReleaseContext";
import { ReleaseDot } from "@/components/releases/ReleaseUpdates";
import { releaseCopy } from "@/lib/releases/releaseCopy";
import { Monitor, Moon, Settings, Sparkles, Sun } from "lucide-react";
import { Tooltip } from "@/components/Tooltip";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { searchRecoveryCopy } from "@/components/training/wordlist/searchRecoveryCopy";
import styles from "./AppFrame.module.css";
import practiceTheme from "@/components/practice/ui/practiceTheme.module.css";
import type { ThemePreference } from "@/lib/training/useTrainingPreferences";

const copy = localizedSection("utilityNavigation") satisfies Record<OnboardingLanguage, Record<string, string>>;

export type AppUtilityNavProps = {
  interfaceLanguage: OnboardingLanguage;
  themePreference: ThemePreference;
  settingsActive?: boolean;
  disabled?: boolean;
  onCycleTheme: () => void;
  onOpenSettings: () => void;
};

export const AssistantLauncherContext = React.createContext<{
  open: boolean;
  toggle: (opener: HTMLButtonElement) => void;
} | null>(null);

export function AssistantLauncher({ language, disabled, immersive = false }: {
  language: OnboardingLanguage;
  disabled?: boolean;
  immersive?: boolean;
}) {
  const assistant = React.useContext(AssistantLauncherContext);
  if (!assistant) return null;
  const label = searchRecoveryCopy(language).chat;
  const button = (
    <button type="button" className={immersive ? styles.immersiveAssistant : `${practiceTheme.theme} ${styles.assistantLauncher}`}
      data-colour-mode={immersive ? undefined : "app"}
      data-global-assistant="" data-tour="global-assistant" aria-label={label}
      aria-expanded={assistant.open} aria-controls={assistant.open ? "global-assistant-panel" : undefined}
      disabled={disabled} onClick={event => assistant.toggle(event.currentTarget)}>
      <Sparkles aria-hidden="true" size={18} strokeWidth={1.5} />
    </button>
  );
  return immersive ? button : <Tooltip content={label} side="bottom" showOnFocus={false} mouseHoverOnly>{button}</Tooltip>;
}

function UtilityButton({
  label,
  current = false,
  onClick,
  children,
  tour,
  disabled = false,
  description,
}: {
  label: string;
  description?: string;
  current?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  tour?: string;
  disabled?: boolean;
}) {
  const descriptionId = React.useId();
  return (
    <Tooltip content={label} side="bottom" showOnFocus={false} mouseHoverOnly>
      <button
        type="button"
        aria-label={label}
        aria-describedby={description ? descriptionId : undefined}
        aria-current={current ? "page" : undefined}
        aria-pressed={current}
        disabled={disabled}
        data-tour={tour}
        onClick={onClick}
        className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] text-slate-600 outline-none hover:bg-slate-400/10 focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:cursor-not-allowed disabled:opacity-50 dark:text-[#BFC7D4] md:h-10 md:w-10"
      >
        {children}
        {description && <span id={descriptionId} className="sr-only">{description}</span>}
      </button>
    </Tooltip>
  );
}

export function AppUtilityNav({
  interfaceLanguage,
  themePreference,
  settingsActive = false,
  disabled = false,
  onCycleTheme,
  onOpenSettings,
}: AppUtilityNavProps) {
  const updates = useReleaseUpdates();
  const text = copy[interfaceLanguage];
  const themeLabel = `${text.theme}: ${text[themePreference]}`;
  const ThemeIcon = { light: Sun, dark: Moon, system: Monitor }[themePreference];

  return (
    <div className="flex items-center gap-1 justify-self-end text-sm text-slate-500 md:gap-2 dark:text-slate-300">
      <AssistantLauncher language={interfaceLanguage} disabled={disabled}/>
      <UtilityButton
        label={themeLabel}
        tour="theme-switch"
        onClick={onCycleTheme}
        disabled={disabled}
      >
        <ThemeIcon
          aria-hidden="true"
          className="h-[18px] w-[18px]"
          strokeWidth={1.5}
        />
      </UtilityButton>
      <UtilityButton
        label={text.settings}
        description={updates?.attention ? releaseCopy(interfaceLanguage).unread : undefined}
        current={settingsActive}
        onClick={onOpenSettings}
        disabled={disabled}
        tour="settings-button"
      >
        {updates?.attention && <ReleaseDot gear />}
        <Settings
          aria-hidden="true"
          className="h-[18px] w-[18px]"
          strokeWidth={1.5}
        />
      </UtilityButton>
    </div>
  );
}
