"use client";
import { createContext } from "react";
import type { InterfaceLanguage } from "./registry";

export const GuestInterfaceLanguage = createContext<InterfaceLanguage | null>(null);
