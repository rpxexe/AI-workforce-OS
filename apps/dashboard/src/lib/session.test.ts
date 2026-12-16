import assert from "node:assert/strict";
import { test } from "node:test";
import { SessionChangedError, claimsOf, deviceName, nextPath, tokenSource } from "./session.ts";

const tokenFor = (seconds: number, org: string | null = "org_a") =>
  `h.${Buffer.from(JSON.stringify({ iat: 1000, exp: 1000 + seconds, org })).toString("base64url")}.s`;

test("tokenSource: one request for many callers, kept until shortly before it expires, measured on this computer's clock", async () => {
  let asked = 0;
  let now = 5_000_000; // nothing like the token's own times: a wrong clock must not matter
  const tokens = tokenSource(async () => (asked++, tokenFor(300)), () => now);
  const [a, b] = await Promise.all([tokens.get(), tokens.get()]);
  assert.equal(a, b);
  now += 269_000;
  await tokens.get();
  assert.equal(asked, 1);
  now += 2_000;
  await tokens.get();
  assert.equal(asked, 2);
});

test("tokenSource: clearing drops the token, also one still on its way; a failure or no session is not kept", async () => {
  const answers: ((t: string | null) => void)[] = [];
  const tokens = tokenSource(() => new Promise((r) => void answers.push(r)), () => 0);
  const old = tokens.get();
  tokens.clear();
  const fresh = tokens.get();
  answers[1]!(tokenFor(300, "org_b"));
  answers[0]!(tokenFor(300, "org_a"));
  await old;
  assert.equal(claimsOf((await fresh)!).org, "org_b");
  assert.equal(claimsOf((await tokens.get())!).org, "org_b", "the late answer for the previous organization is not kept");

  let n = 0;
  const flaky = tokenSource(async () => { if (n++ === 0) throw new Error("offline"); return n === 2 ? null : tokenFor(300); }, () => 0);
  await assert.rejects(flaky.get());
  assert.equal(await flaky.get(), null);
  assert.ok(await flaky.get());
});

test("tokenSource: a token of another session or organization than the page shows is never handed out", async () => {
  let shown = "org_a";
  const answers = [tokenFor(300, "org_a"), tokenFor(300, "org_b"), tokenFor(300, "org_c")];
  const tokens = tokenSource(async () => answers.shift()!, () => 0, (c) => c.org === shown);
  await tokens.get();
  shown = "org_b"; // switched in another tab
  assert.equal(claimsOf((await tokens.get())!).org, "org_b", "the kept token is not used");
  shown = "org_c";
  answers.unshift(tokenFor(300, "org_b"));
  await assert.rejects(tokens.get(), SessionChangedError);
  assert.equal(claimsOf((await tokens.get())!).org, "org_c");
});

test("nextPath: only pages of this site; everything else is the dashboard", () => {
  assert.equal(nextPath("/calls?x=1"), "/calls?x=1");
  assert.equal(nextPath("/accept-invitation?id=abc"), "/accept-invitation?id=abc");
  for (const bad of [null, "", "https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example", "/.//evil.example", "javascript:alert(1)", "/sign-in?next=/x"]) assert.equal(nextPath(bad), "/dashboard", String(bad));
});

test("deviceName: browser and system in words", () => {
  assert.equal(deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"), "Chrome on Windows");
  assert.equal(deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0"), "Edge on Windows");
  assert.equal(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"), "Safari on iPhone");
  assert.equal(deviceName(null), "Unknown device");
});
