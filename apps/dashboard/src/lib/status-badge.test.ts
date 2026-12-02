import assert from "node:assert/strict";
import { test } from "node:test";
import { badgeView, stateTone } from "./status-badge.ts";

test("badgeView: labels and tones for every result, including loading and a failed fetch", () => {
  const at = "2026-12-02T00:00:00Z";
  assert.deepEqual(badgeView("error"), { label: "Status unavailable", tone: "muted" });
  assert.deepEqual(badgeView("loading"), { label: "Checking status", tone: "muted" });
  assert.deepEqual(badgeView({ status: "operational", updatedAt: at }), { label: "All systems normal", tone: "success" });
  assert.deepEqual(badgeView({ status: "degraded", updatedAt: at }), { label: "Degraded performance", tone: "warning" });
  assert.deepEqual(badgeView({ status: "maintenance", updatedAt: at }), { label: "Under maintenance", tone: "warning" });
  assert.deepEqual(badgeView({ status: "partial_outage", updatedAt: at }), { label: "Partial outage", tone: "destructive" });
  assert.deepEqual(badgeView({ status: "major_outage", updatedAt: at }), { label: "Major outage", tone: "destructive" });
  assert.deepEqual(badgeView({ status: "unknown", updatedAt: at }), { label: "Status unavailable", tone: "muted" });
});

test("stateTone: the same mapping the badge uses", () => {
  assert.equal(stateTone("operational"), "success");
  assert.equal(stateTone("unknown"), "muted");
});
