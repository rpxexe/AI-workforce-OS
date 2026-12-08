import assert from "node:assert/strict";
import { test } from "node:test";
import { autoThemeScript, clockTheme } from "./auto-theme.ts";

const at = (h: number, m = 0) => new Date(2026, 11, 8, h, m);

test("clockTheme: light from 07:00 to 18:59, dark otherwise", () => {
  assert.equal(clockTheme(at(6, 59)), "dark");
  assert.equal(clockTheme(at(7)), "light");
  assert.equal(clockTheme(at(18, 59)), "light");
  assert.equal(clockTheme(at(19)), "dark");
  assert.equal(clockTheme(at(0)), "dark");
});

test("autoThemeScript: the inline copy uses the same hours and is valid JavaScript", () => {
  assert.match(autoThemeScript, /h>=7&&h<19/);
  assert.doesNotThrow(() => new Function(autoThemeScript));
});
