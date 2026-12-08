// /platform signs in with its own accounts (never Clerk); the API checks its session cookie.
// Matched exactly: "/" (the landing page; as a prefix it would open every route), and the files search engines and link
// previews fetch, which the proxy matcher does not skip (.txt and .xml are not in its static-file list).
const PUBLIC_EXACT = new Set(["/", "/robots.txt", "/sitemap.xml"]);
const MARKETING_PREFIXES = ["/status", "/pricing", "/use-cases", "/demo"];
const PUBLIC_PREFIXES = [...MARKETING_PREFIXES, "/sign-in", "/sign-up", "/platform", "/api/platform"];

/** Pages a signed-out visitor may open; everything else requires a Clerk session. */
export function isPublicPath(pathname: string): boolean {
  // The share image of a route group is served as /opengraph-image-<hash>.
  return PUBLIC_EXACT.has(pathname) || pathname.startsWith("/opengraph-image") || PUBLIC_PREFIXES.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

/** The marketing pages and their files: no sign-in, no Clerk state needed to render them. */
const isMarketingPath = (pathname: string) =>
  PUBLIC_EXACT.has(pathname) || pathname.startsWith("/opengraph-image") || MARKETING_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/**
 * True when the proxy can skip Clerk entirely: a marketing page and no Clerk cookie (a visitor who never signed in).
 * Clerk's development instance otherwise "handshakes" every new visitor through redirects (seconds on the landing page).
 * Signed-in visitors carry __client_uat / __session (suffixed per instance), so they still reach Clerk (it keeps their session fresh).
 */
export function skipsClerk(pathname: string, cookieNames: string[]): boolean {
  return isMarketingPath(pathname) && !cookieNames.some((name) => name.startsWith("__client_uat") || name.startsWith("__session"));
}
