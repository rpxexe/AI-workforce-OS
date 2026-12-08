"use client";

import { useTheme } from "next-themes";
import { useEffect } from "react";
import { clockTheme, pickedToday } from "@/lib/auto-theme";

/** Keeps an open tab in step with the clock: at 07:00 it turns light, at 19:00 dark, unless a theme was picked today. */
export function AutoTheme() {
  const { resolvedTheme, setTheme } = useTheme();
  useEffect(() => {
    const check = () => {
      const want = clockTheme();
      if (!pickedToday() && resolvedTheme !== want) setTheme(want);
    };
    check();
    const id = setInterval(check, 60_000);
    return () => clearInterval(id);
  }, [resolvedTheme, setTheme]);
  return null;
}
