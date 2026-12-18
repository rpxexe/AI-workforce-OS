import assert from "node:assert/strict";
import { test } from "node:test";
import { hasSessionCookie, isPublicPath } from "./public-paths.ts";

test("isPublicPath: the landing page, status page, sign-in/up and platform are public", () => {
  for (const path of ["/", "/status", "/pricing", "/use-cases", "/demo", "/docs", "/docs/reference", "/sign-in", "/sign-up", "/verify-email", "/forgot-password", "/reset-password", "/accept-invitation", "/api/auth/get-session", "/platform", "/platform/login", "/api/platform/auth/me"])
    assert.equal(isPublicPath(path), true, path);
});

test("isPublicPath: the dashboard and lookalike paths stay protected; / is not a prefix", () => {
  for (const path of ["/dashboard", "/employees", "/statusx", "/pricingx", "/use-casesx", "/demox", "/docsx", "/sign-inx", "/platformx", "/api/other"])
    assert.equal(isPublicPath(path), false, path);
});

test("isPublicPath: search engines and link previews reach robots, the sitemap and the share image", () => {
  for (const path of ["/robots.txt", "/sitemap.xml", "/opengraph-image", "/opengraph-image-pwu6ef", "/status/opengraph-image"]) assert.equal(isPublicPath(path), true, path);
  for (const path of ["/robots.txtx", "/sitemap.xml/x", "/opengraph"]) assert.equal(isPublicPath(path), false, path);
});

test("hasSessionCookie: Better Auth's session cookie, with and without the secure prefix; nothing else", () => {
  assert.equal(hasSessionCookie(["theme", "better-auth.session_token"]), true);
  assert.equal(hasSessionCookie(["__Secure-better-auth.session_token"]), true);
  assert.equal(hasSessionCookie(["signed_in", "platform_session", "__session", "x-better-auth.session_token"]), false);
});
