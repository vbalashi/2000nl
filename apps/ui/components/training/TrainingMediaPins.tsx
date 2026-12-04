"use client";

import React from "react";

type Side = "face" | "answer";
export type TrainingMediaPin = "faceAudio" | "answerAudio" | "translation";
export type TrainingAudioAction = (trigger?: "manual" | "automatic") => void;

const unpinned: Record<TrainingMediaPin, boolean> = {
  faceAudio: false, answerAudio: false, translation: false,
};

const Context = React.createContext<{
  active: boolean;
  pins: typeof unpinned;
  toggle: (pin: TrainingMediaPin) => void;
  unlockAudio: () => void;
  visitAudio: (identity: string, side: Side) => boolean;
} | null>(null);

export function TrainingMediaPinsProvider({ active, unlockAudio, children }: {
  active: boolean;
  unlockAudio: () => void;
  children: React.ReactNode;
}) {
  const [pins, setPins] = React.useState(unpinned);
  const visit = React.useRef<{ identity: string; sides: Set<Side> } | null>(null);
  const toggle = React.useCallback((pin: TrainingMediaPin) => {
    setPins(current => ({ ...current, [pin]: !current[pin] }));
  }, []);
  const visitAudio = React.useCallback((identity: string, side: Side) => {
    if (visit.current?.identity !== identity) visit.current = { identity, sides: new Set() };
    if (visit.current.sides.has(side)) return false;
    visit.current.sides.add(side);
    return true;
  }, []);
  const value = React.useMemo(() => ({ active, pins, toggle, unlockAudio, visitAudio }),
    [active, pins, toggle, unlockAudio, visitAudio]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useTrainingMediaPin(pin?: TrainingMediaPin) {
  const media = React.useContext(Context);
  if (!pin || !media?.active) return undefined;
  return {
    pinned: media.pins[pin],
    toggle: () => media.toggle(pin),
    unlockAudio: pin !== "translation" ? media.unlockAudio : undefined,
  };
}

export function useTrainingMediaOnPresentation({ identity, side, ready, onPlayAudio, onShowTranslation }: {
  identity: string;
  side: Side;
  ready: boolean;
  onPlayAudio?: TrainingAudioAction;
  onShowTranslation?: () => void;
}) {
  const media = React.useContext(Context);
  const translationVisit = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!media?.active || !ready) return;
    const audioPin = side === "face" ? "faceAudio" : "answerAudio";
    if (media.visitAudio(identity, side) && media.pins[audioPin] && !document.hidden) {
      onPlayAudio?.("automatic");
    }
    if (side === "answer" && onShowTranslation && translationVisit.current !== identity) {
      translationVisit.current = identity;
      if (media.pins.translation) onShowTranslation();
    }
  }, [media, identity, side, ready, onPlayAudio, onShowTranslation]);
}
