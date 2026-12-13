"use client";

import { useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { browserSessionWaitMs, readBrowserSession } from "./browserSession";
import { supabase } from "@/lib/supabaseClient";

type BrowserSessionState =
  | { status: "loading" | "delayed" | "unavailable" }
  | { status: "resolved"; session: Session | null };

export function useBrowserSession(enabled = true) {
  const [state, setState] = useState<BrowserSessionState>({ status: "loading" });
  const retry = useRef<() => void>(() => {});

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let reading = false;
    let authVersion = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function read() {
      if (reading) return;
      reading = true;
      const version = authVersion;
      setState({ status: "loading" });
      timer = setTimeout(() => setState({ status: "delayed" }), browserSessionWaitMs);
      void readBrowserSession().then(({ data, error }) => {
        if (!active || version !== authVersion) return;
        setState(error ? { status: "unavailable" } : { status: "resolved", session: data.session });
      }, () => {
        if (active && version === authVersion) setState({ status: "unavailable" });
      }).finally(() => {
        reading = false;
        clearTimeout(timer);
      });
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      // The SDK also emits INITIAL_SESSION with null if its read fails.
      if (event === "INITIAL_SESSION") return;
      authVersion += 1;
      clearTimeout(timer);
      setState({ status: "resolved", session });
    });
    read();
    retry.current = read;

    return () => {
      active = false;
      clearTimeout(timer);
      subscription.unsubscribe();
      retry.current = () => {};
    };
  }, [enabled]);

  return { state, retry: () => retry.current() };
}
