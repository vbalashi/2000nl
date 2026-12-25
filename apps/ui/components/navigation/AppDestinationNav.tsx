"use client";
import { getWordMapCopy } from "@/components/words/copy";

import React, { useLayoutEffect, useRef, useState } from "react";
import { ChartNoAxesColumn, Gamepad2, Library, Play } from "lucide-react";
import type { OnboardingLanguage } from "@/lib/onboardingI18n";
import { getInterfaceCatalog } from "@/lib/i18n/catalog";
import { GuestInterfaceLanguage } from "@/lib/i18n/guestInterfaceContext";
import { getUiMessages } from "@/lib/uiMessages";
import type {
  AppDestination,
  PrimaryNavigationDestination,
} from "./appDestination";
import { WordGamesContext } from "./WordGamesContext";
import ru from "@/app/games/entry.ru.json";
import en from "@/app/games/entry.en.json";
import styles from "./AppFrame.module.css";

type NavItem = PrimaryNavigationDestination | "games";

export function appDestinationLabel(
  interfaceLanguage: OnboardingLanguage,
  destination: AppDestination,
) {
  const messages = getUiMessages(interfaceLanguage);
  if (destination === "statistics") return getWordMapCopy(interfaceLanguage).progress;

  return destination === "billing" ? messages.settings.billing : messages.navigation[destination];
}

function DestinationIcon({
  destination,
}: {
  destination: NavItem;
}) {
  const iconProps = { "aria-hidden": true } as const;
  if (destination === "training") return <Play {...iconProps} />;
  if (destination === "games") return <Gamepad2 {...iconProps} />;
  if (destination === "library") return <Library {...iconProps} />;
  return <ChartNoAxesColumn {...iconProps} />;
}

type Props = {
  active: PrimaryNavigationDestination | null;
  interfaceLanguage: OnboardingLanguage;
  disabled?: boolean;
  variant?: "bar" | "tabs";
  onNavigate: (destination: AppDestination) => void;
};

export function AppDestinationNav({
  active,
  interfaceLanguage,
  disabled = false,
  variant = "bar",
  onNavigate,
}: Props) {
  const games = React.useContext(WordGamesContext);
  const guestLanguage = React.useContext(GuestInterfaceLanguage);
  const gamesLabel = guestLanguage
    ? getInterfaceCatalog(guestLanguage).features.guestGames.nav
    : (interfaceLanguage === "ru" ? ru : en).nav;
  const showGames = !!games;
  const destinations: NavItem[] = showGames
    ? ["training", "games", "library", "statistics"]
    : ["training", "library", "statistics"];
  const current = showGames && games.active ? "games" : active;
  const navRef = useRef<HTMLElement>(null);
  const [indicator, setIndicator] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      const button = nav.querySelector<HTMLButtonElement>(
        'button[aria-current="page"]',
      );
      if (!button || !button.offsetWidth) {
        setIndicator(null);
        return;
      }
      setIndicator({
        x: button.offsetLeft,
        y: button.offsetTop,
        width: button.offsetWidth,
        height: button.offsetHeight,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    for (const button of nav.querySelectorAll("button"))
      observer.observe(button);
    return () => observer.disconnect();
  }, [current, showGames, interfaceLanguage, variant]);
  return (
    <nav
      ref={navRef}
      data-word-games={showGames || undefined}
      lang={interfaceLanguage}
      aria-label={getUiMessages(interfaceLanguage).navigation.primary}
      className={variant === "tabs" ? styles.tabBarNav : styles.primaryNav}
    >
      {indicator ? (
        <span
          aria-hidden="true"
          data-testid="navigation-selection"
          className={styles.selection}
          style={{
            transform: `translate(${indicator.x}px,${indicator.y}px)`,
            width: indicator.width,
            height: indicator.height,
          }}
        />
      ) : null}
      {destinations.map((destination) => (
        <button
          key={destination}
          data-onboarding={`nav-${destination}`}
          type="button"
          disabled={disabled}
          aria-current={current === destination ? "page" : undefined}
          onClick={() => destination === "games" ? games?.onOpen() : onNavigate(destination)}
        >
          <DestinationIcon destination={destination} />
          {destination === "games" ? gamesLabel : appDestinationLabel(interfaceLanguage, destination)}
        </button>
      ))}
    </nav>
  );
}
