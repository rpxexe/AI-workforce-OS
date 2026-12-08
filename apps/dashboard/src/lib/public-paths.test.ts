import assert from "node:assert/strict";
import { test } from "node:test";
import { isPublicPath, skipsClerk } from "./public-paths.ts";

test("isPublicPath: the landing page, status page, sign-in/up and platform are public", () => {
  for (const path of ["/", "/status", "/pricing", "/use-cases", "/demo", "/sign-in", "/sign-in/factor-one", "/sign-up", "/platform", "/platform/login", "/api/platform/auth/me"])
    assert.equal(isPublicPath(path), true, path);
});

test("isPublicPath: the dashboard and lookalike paths stay protected; / is not a prefix", () => {
  for (const path of ["/dashboard", "/employees", "/statusx", "/pricingx", "/use-casesx", "/demox", "/sign-inx", "/platformx", "/api/other"])
    assert.equal(isPublicPath(path), false, path);
});

test("isPublicPath: search engines and link previews reach robots, the sitemap and the share image", () => {
  for (const path of ["/robots.txt", "/sitemap.xml", "/opengraph-image", "/opengraph-image-pwu6ef", "/status/opengraph-image"]) assert.equal(isPublicPath(path), true, path);
  for (const path of ["/robots.txtx", "/sitemap.xml/x", "/opengraph"]) assert.equal(isPublicPath(path), false, path);
});

test("skipsClerk: only public marketing files for visitors with no Clerk cookie", () => {
  assert.equal(skipsClerk("/", []), true);
  assert.equal(skipsClerk("/status", ["theme"]), true);
  assert.equal(skipsClerk("/robots.txt", []), true);
  assert.equal(skipsClerk("/pricing", []), true);
  assert.equal(skipsClerk("/use-cases", []), true);
  assert.equal(skipsClerk("/demo", []), true);
  // A signed-in (or signing-in) visitor still goes through Clerk.
  assert.equal(skipsClerk("/", ["__client_uat_AbC123"]), false);
  assert.equal(skipsClerk("/", ["__session"]), false);
  // Everything else always goes through Clerk.
  assert.equal(skipsClerk("/dashboard", []), false);
  assert.equal(skipsClerk("/sign-in", []), false);
  assert.equal(skipsClerk("/platform", []), false);
});
