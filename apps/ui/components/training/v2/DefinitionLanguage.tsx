"use client";
import React from "react";

type Choice = [boolean, React.Dispatch<React.SetStateAction<boolean>>];
const Context = React.createContext<Choice | null>(null);

/** Keep the choice across card remounts, scoped to this training run. */
export function DefinitionLanguage({children, initial = false}: {children: React.ReactNode; initial?: boolean}) {
  const choice = React.useState(initial);
  return <Context.Provider value={choice}>{children}</Context.Provider>;
}

export function useDefinitionLanguage() {
  const local = React.useState(false);
  return React.useContext(Context) ?? local;
}
