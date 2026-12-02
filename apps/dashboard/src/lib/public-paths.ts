// /platform signs in with its own accounts (never Clerk); the API checks its session cookie.
// "/" (the landing page) is matched exactly: as a prefix it would open every route.
const PUBLIC_PREFIXES = ["/status", "/sign-in", "/sign-up", "/platform", "/api/platform"];

/** Pages a signed-out visitor may open; everything else requires a Clerk session. */
export function isPublicPath(pathname: string): boolean {
  return pathname === "/" || PUBLIC_PREFIXES.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}
