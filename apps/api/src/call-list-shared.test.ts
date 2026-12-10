import assert from "node:assert/strict";
import { test } from "node:test";
import { createCallListSchema, DAYS, isWithinWorkingHours, normalizePhone } from "@workforce/shared";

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

test("normalizePhone refuses cells that would dial the wrong person", () => {
  assert.equal(normalizePhone("9.19877E+11", "+91"), null); // Excel rounded the number in a CSV: digits are lost
  assert.equal(normalizePhone("919876543210.0", "+91"), "+919876543210"); // a float export
  assert.equal(normalizePhone("987654321", "+91"), null); // one digit short, no + : not a foreign number
  assert.equal(normalizePhone("98765432101", "+91"), null); // one digit too many
  assert.equal(normalizePhone("4155550100", "+1"), "+14155550100");
});

test("isWithinWorkingHours reads the employee's time zone", () => {
  const hours = { timezone: "Asia/Kolkata", days: DAYS.map((day) => ({ day, enabled: day !== "sun", start: "09:00", end: "18:00" })) };
  assert.equal(isWithinWorkingHours(hours, new Date("2026-12-07T04:00:00Z")), true); // Mon 09:30 IST
  assert.equal(isWithinWorkingHours(hours, new Date("2026-12-07T12:30:00Z")), false); // Mon 18:00 IST
  assert.equal(isWithinWorkingHours(hours, new Date("2026-12-06T05:00:00Z")), false); // Sunday
});

test("the create schema defaults to one try an hour apart and refuses more than 10 tries", () => {
  const base = { name: "L", employeeId: "e", rows: [{ row: 2, phone: "1" }] };
  const parsed = createCallListSchema.parse(base);
  assert.deepEqual([parsed.maxAttempts, parsed.retryAfterMinutes], [1, 60]);
  assert.equal(createCallListSchema.safeParse({ ...base, maxAttempts: 11 }).success, false);
  assert.equal(createCallListSchema.safeParse({ ...base, retryAfterMinutes: 4 }).success, false);
});

test("a list's own calling window needs at least one day on", () => {
  const base = { name: "L", employeeId: "e", rows: [{ row: 2, phone: "1" }] };
  const window = (on: boolean) => ({ timezone: "Asia/Kolkata", days: DAYS.map((day) => ({ day, enabled: on && day === "mon", start: "09:00", end: "18:00" })) });
  const off = createCallListSchema.safeParse({ ...base, window: window(false) });
  assert.equal(off.success, false);
  assert.match(off.error?.issues[0]?.message ?? "", /at least one day/);
  assert.equal(createCallListSchema.safeParse({ ...base, window: window(true) }).success, true);
  assert.equal(createCallListSchema.safeParse({ ...base, window: null }).success, true);
});
