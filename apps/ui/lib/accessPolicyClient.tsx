"use client";

import { createContext, useContext, type ReactNode } from "react";

const CommercialPolicy = createContext(false);

export function CommercialPolicyProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  return <CommercialPolicy.Provider value={enabled}>{children}</CommercialPolicy.Provider>;
}

export function useCommercialEnabled() {
  return useContext(CommercialPolicy);
}
