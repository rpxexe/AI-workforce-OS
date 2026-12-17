"use client";

// Who is signed in on this browser. The session itself is an HttpOnly cookie that scripts cannot read; this holds what
// /api/auth/me says about it and the short-lived token every API request carries (apps/api/src/identity.ts).
import { orgRoleOf, type SignedIn } from "@workforce/shared";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { SessionError, claimsOf, tokenSource } from "@/lib/session";

/** Undefined until the first answer. */
let me: SignedIn | undefined;
let latest = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Asks again who is signed in. A failure keeps what is known; with nothing known yet it tries again in 3 seconds. */
export async function loadSession(): Promise<SignedIn | undefined> {
  const mine = ++latest;
  try {
    const res = await fetch("/api/auth/me");
    if (!res.ok) throw new Error(String(res.status));
    const next = (await res.json()) as SignedIn;
    if (mine !== latest) return me;
    me = next;
    for (const listener of listeners) listener();
  } catch {
    if (!me && mine === latest) setTimeout(() => void loadSession(), 3000);
  }
  return me;
}

const fitsPage = ({ sid, org }: { sid: string; org: string | null }) => !me || (sid === me.sessionId && org === me.orgId);

const tokens = tokenSource(async () => {
  const res = await fetch("/api/auth/token");
  if (res.status === 401) {
    // Signed out meanwhile, here or from another device: AuthProvider takes the person to the sign-in page.
    void loadSession();
    return null;
  }
  if (!res.ok) throw new SessionError("The server could not renew your session. Try again.");
  const { token } = (await res.json()) as { token: string };
  // Another tab switched organization or account (all tabs share the cookie): this one follows.
  if (!fitsPage(claimsOf(token))) void loadSession();
  return token;
}, Date.now, fitsPage);

const getToken = () => tokens.get();

/** After anything that changes the session: signing in, switching or leaving an organization, a new password. */
export function refreshSession() {
  tokens.clear();
  return loadSession();
}

/** Opens a page with a full load, which also drops everything the previous session had in memory. */
export const openFresh = (path: string) => window.location.assign(path);

export async function signOut(next = "/sign-in") {
  tokens.clear();
  const res = await fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
  if (res?.ok) openFresh(next);
  else toast.error("You are still signed in", { description: "Signing out did not work. Try again." });
}

/** The signed-in user and their active organization. `orgRole` is one of the two roles the app checks (ADMIN_ROLE or not). */
export function useAuth() {
  const state = useSyncExternalStore(subscribe, () => me, () => undefined);
  const organizations = state?.organizations ?? [];
  const organization = organizations.find((o) => o.id === state?.orgId) ?? null;
  return {
    isLoaded: state !== undefined,
    user: state?.user ?? null,
    userId: state?.user?.id ?? null,
    sessionId: state?.sessionId ?? null,
    orgId: organization?.id ?? null,
    orgRole: organization && orgRoleOf(organization.role),
    organization,
    organizations,
    getToken,
  };
}
