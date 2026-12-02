import assert from "node:assert/strict";
import { test } from "node:test";
import { isPublicPath } from "./public-paths.ts";

test("isPublicPath: the landing page, status page, sign-in/up and platform are public", () => {
  for (const path of ["/", "/status", "/sign-in", "/sign-in/factor-one", "/sign-up", "/platform", "/platform/login", "/api/platform/auth/me"])
    assert.equal(isPublicPath(path), true, path);
});

test("isPublicPath: the dashboard and lookalike paths stay protected; / is not a prefix", () => {
  for (const path of ["/dashboard", "/employees", "/statusx", "/sign-inx", "/platformx", "/api/other"])
    assert.equal(isPublicPath(path), false, path);
});
