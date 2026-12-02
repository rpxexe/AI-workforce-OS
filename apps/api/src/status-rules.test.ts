// Pure status rules (packages/shared/src/status.ts); no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { componentState, dayLevel, overallState, STATE_LABEL, STATUS_COMPONENTS } from "@workforce/shared";

const now = new Date("2026-12-02T12:00:00Z");
const ago = (s: number) => new Date(now.getTime() - s * 1000);
const checks = (...ok: boolean[]) => ok.map((o, i) => ({ ok: o, checkedAt: ago(60 * (i + 1)) }));

test("STATUS_COMPONENTS: the nine components with their public names", () => {
  assert.deepEqual(
    STATUS_COMPONENTS.map((c) => [c.id, c.name]),
    [
      ["api", "API"],
      ["database", "Database"],
      ["redis", "Realtime and rate limits"],
      ["jobs", "Background jobs"],
      ["ai", "AI models"],
      ["voice", "Voice calls"],
      ["whatsapp", "WhatsApp"],
      ["webchat", "Web chat"],
      ["email", "Email"],
    ],
  );
});

test("componentState: an open incident wins; otherwise the last 3 checks decide; stale or none is unknown", () => {
  assert.equal(componentState(checks(true, true, true), "partial_outage", now), "partial_outage");
  assert.equal(componentState(checks(true, true, true), null, now), "operational");
  assert.equal(componentState(checks(true, false, true), null, now), "degraded");
  assert.equal(componentState(checks(false, false, false), null, now), "major_outage");
  assert.equal(componentState([{ ok: true, checkedAt: ago(6 * 60) }], null, now), "unknown");
  assert.equal(componentState([], null, now), "unknown");
  // Only the newest three count, whatever order they arrive in.
  assert.equal(componentState([...checks(true, true, true), { ok: false, checkedAt: ago(600) }], null, now), "operational");
});

test("overallState: the worst wins; unknown only when everything is unknown", () => {
  assert.equal(overallState(["operational", "degraded", "operational"]), "degraded");
  assert.equal(overallState(["maintenance", "operational"]), "maintenance");
  assert.equal(overallState(["major_outage", "partial_outage"]), "major_outage");
  assert.equal(overallState(["unknown", "operational"]), "operational");
  assert.equal(overallState(["unknown", "unknown"]), "unknown");
  assert.equal(overallState([]), "unknown");
});

test("dayLevel: no data, then 99.9% / 99% thresholds; a major incident is at least destructive", () => {
  assert.equal(dayLevel(null, false), "none");
  assert.equal(dayLevel({ checks: 0, failures: 0 }, false), "none");
  assert.equal(dayLevel({ checks: 1000, failures: 1 }, false), "success");
  assert.equal(dayLevel({ checks: 1000, failures: 5 }, false), "warning");
  assert.equal(dayLevel({ checks: 1000, failures: 20 }, false), "destructive");
  assert.equal(dayLevel({ checks: 1000, failures: 0 }, true), "destructive");
});

test("STATE_LABEL: exact public wording", () => {
  assert.deepEqual(STATE_LABEL, {
    operational: "All systems normal",
    degraded: "Degraded performance",
    partial_outage: "Partial outage",
    major_outage: "Major outage",
    maintenance: "Under maintenance",
    unknown: "Status unavailable",
  });
});
