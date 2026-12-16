// The browser's side of customer sign-in, without React or the network (auth-client.ts has those).

/** What an API token says about itself. Never trusted for access: the API checks the signature and the membership. */
export const claimsOf = (token: string) => {
  const part = (token.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(atob(part)) as { iat: number; exp: number; sid: string; org: string | null };
};

/** No API token: its message says why, where a failed request would only say that the server cannot be reached. */
export class SessionError extends Error {}

/** The session changed in another tab while this page still shows the previous one. */
export class SessionChangedError extends SessionError {
  constructor() {
    super("You switched account or organization in another tab. Try again.");
  }
}

/**
 * The 5-minute API token, in memory only. Callers at the same moment share one request; it is asked for again 30 seconds
 * before it expires. Its lifetime is counted from its arrival, so a computer with a wrong clock works too. `fits`
 * says whether a token is for what the page shows: another one is never handed out, or the page would change the wrong
 * organization.
 */
export function tokenSource(fetchToken: () => Promise<string | null>, now: () => number = Date.now, fits: (claims: ReturnType<typeof claimsOf>) => boolean = () => true) {
  let current: { token: string; until: number } | null = null;
  let pending: Promise<string | null> | null = null;
  return {
    get(): Promise<string | null> {
      if (current && now() < current.until && fits(claimsOf(current.token))) return Promise.resolve(current.token);
      if (pending) return pending;
      const mine = fetchToken()
        .then((token) => {
          if (token && !fits(claimsOf(token))) throw new SessionChangedError();
          if (token && pending === mine) {
            const { iat, exp } = claimsOf(token);
            current = { token, until: now() + (exp - iat - 30) * 1000 };
          }
          return token;
        })
        .finally(() => {
          if (pending === mine) pending = null;
        });
      pending = mine;
      return mine;
    },
    /** After signing out or switching organization: an answer still on its way is not kept either. */
    clear() {
      current = null;
      pending = null;
    },
  };
}

/** Where to go after signing in: a page of this site (never another address, never back to sign-in), else the dashboard. */
export function nextPath(next: string | null | undefined): string {
  if (!next?.startsWith("/")) return "/dashboard";
  const url = new URL(next, "http://this.site");
  const path = url.pathname + url.search + url.hash;
  return url.host === "this.site" && !path.startsWith("//") && !/^\/sign-(in|up)\b/.test(path) ? path : "/dashboard";
}

const BROWSERS: [RegExp, string][] = [[/Edg/, "Edge"], [/OPR|Opera/, "Opera"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]];
const SYSTEMS: [RegExp, string][] = [[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS/, "Mac"], [/Linux/, "Linux"]];

/** "Chrome on Windows", for the list of signed-in devices. */
export function deviceName(userAgent: string | null | undefined): string {
  const find = (list: [RegExp, string][]) => list.find(([pattern]) => pattern.test(userAgent ?? ""))?.[1];
  return [find(BROWSERS), find(SYSTEMS)].filter(Boolean).join(" on ") || "Unknown device";
}
