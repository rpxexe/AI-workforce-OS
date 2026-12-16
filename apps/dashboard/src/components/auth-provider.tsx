"use client";

import { useEffect, type ReactNode } from "react";
import { loadSession, openFresh, useAuth } from "@/lib/auth-client";

/**
 * Loads who is signed in, for the app and the sign-in pages, and looks again when the person comes back to the tab. Not in the
 * root layout: marketing and platform pages must not ask. `required`: someone signed out goes to the sign-in page, then back.
 */
export function AuthProvider({ required = false, children }: { required?: boolean; children: ReactNode }) {
  const { isLoaded, userId } = useAuth();
  useEffect(() => {
    const look = () => void (document.hidden || loadSession());
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, []);
  const signedOut = required && isLoaded && !userId;
  useEffect(() => {
    if (signedOut) openFresh(`/sign-in?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }, [signedOut]);
  return children;
}
