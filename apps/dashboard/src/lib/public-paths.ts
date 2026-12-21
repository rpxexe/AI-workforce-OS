// /platform signs in with its own accounts; the API checks its session cookie.
// Matched exactly: "/" (the landing page; as a prefix it would open every route), and the files search engines and link
// previews fetch, which the proxy matcher does not skip (.txt and .xml are not in its static-file list).
const PUBLIC_EXACT = new Set(["/", "/robots.txt", "/sitemap.xml"]);
const PUBLIC_PREFIXES = [
  ...["/status", "/pricing", "/use-cases", "/demo", "/docs"],
  ...["/sign-in", "/sign-up", "/verify-email", "/forgot-password", "/reset-password", "/accept-invitation", "/api/auth"],
  ...["/platform", "/api/platform"],
];

/** Pages a signed-out visitor may open; everything else requires a session. */
export function isPublicPath(pathname: string): boolean {
  // The share image of a route group is served as /opengraph-image-<hash>.
  return PUBLIC_EXACT.has(pathname) || pathname.startsWith("/opengraph-image") || PUBLIC_PREFIXES.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

/**
 * Whether the browser holds a session cookie. Only for choosing between a page and the sign-in page: whether the session is
 * real is decided by the API, which has the data.
 */
export const hasSessionCookie = (cookieNames: string[]) => cookieNames.some((name) => /^(__Secure-)?better-auth\.session_token$/.test(name));
