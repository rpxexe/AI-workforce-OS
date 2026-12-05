import assert from "node:assert/strict";
import { test } from "node:test";
import { DAYS, isWithinWorkingHours, normalizePhone } from "@workforce/shared";

test("normalizePhone turns sheet cells into E.164", () => {
  assert.equal(normalizePhone("98765 43210", "+91"), "+919876543210");
  assert.equal(normalizePhone(919876543210, "+91"), "+919876543210");
  assert.equal(normalizePhone("9.19876543210E+11", "+91"), "+919876543210");
  assert.equal(normalizePhone("09876543210", "+91"), "+919876543210");
  assert.equal(normalizePhone("0091 98765-43210", "+91"), "+919876543210");
  assert.equal(normalizePhone("+1 (415) 555-0100", "+91"), "+14155550100");
  assert.equal(normalizePhone("12345", "+91"), null);
  assert.equal(normalizePhone("call me", "+91"), null);
  assert.equal(normalizePhone("", "+91"), null);
});

test("isWithinWorkingHours reads the employee's time zone", () => {
  const hours = { timezone: "Asia/Kolkata", days: DAYS.map((day) => ({ day, enabled: day !== "sun", start: "09:00", end: "18:00" })) };
  assert.equal(isWithinWorkingHours(hours, new Date("2026-12-07T04:00:00Z")), true); // Mon 09:30 IST
  assert.equal(isWithinWorkingHours(hours, new Date("2026-12-07T12:30:00Z")), false); // Mon 18:00 IST
  assert.equal(isWithinWorkingHours(hours, new Date("2026-12-06T05:00:00Z")), false); // Sunday
});
