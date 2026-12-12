import assert from "node:assert/strict";
import { test } from "node:test";
import { bestTimes, connectRate, funnelOf } from "./call-stats.ts";

const totals = { calls: 10, connected: 6, outbound: 8, outboundConnected: 4, conversations: 5, interested: 2, callback: 1, avgTalkSec: 90 };

test("connect rate is outbound calls a person answered", () => {
  assert.equal(connectRate(totals), 0.5);
  assert.equal(connectRate({ ...totals, outbound: 0, outboundConnected: 0 }), null);
});

test("the funnel shares are of every call placed or received", () => {
  assert.deepEqual(funnelOf(totals).map((s) => s.share), [1, 0.6, 0.5, 0.2]);
  assert.equal(funnelOf({ ...totals, calls: 0 })[0]!.share, null);
});

test("best times need enough calls, then rank by connect rate and volume", () => {
  const cells = [
    { weekday: 1, hour: 10, calls: 4, connected: 3 },
    { weekday: 2, hour: 11, calls: 2, connected: 2 }, // too few calls to judge
    { weekday: 3, hour: 17, calls: 8, connected: 6 },
    { weekday: 5, hour: 9, calls: 5, connected: 1 },
  ];
  assert.deepEqual(bestTimes(cells).map((b) => [b.weekday, b.hour]), [[3, 17], [1, 10], [5, 9]]);
});
