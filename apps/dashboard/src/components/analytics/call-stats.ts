// The Calls tab's numbers: connect rate, the lead funnel and the best hours to call.
import type { CallAnalytics, CallTotals } from "@workforce/shared";

/** Outbound calls a person answered; null with no outbound calls. */
export const connectRate = (t: CallTotals) => (t.outbound > 0 ? t.outboundConnected / t.outbound : null);

/** Placed, answered, talked, interested: each with its share of the calls placed. */
export function funnelOf(t: CallTotals) {
  const steps = [
    { label: "Placed or received", count: t.calls },
    { label: "Answered by a person", count: t.connected },
    { label: "Real conversation", count: t.conversations },
    { label: "Interested", count: t.interested },
  ];
  return steps.map((s) => ({ ...s, share: t.calls > 0 ? s.count / t.calls : null }));
}

/** The hours with the best connect rate, among those with at least `minCalls` calls; best first. */
export function bestTimes(heatmap: CallAnalytics["heatmap"], minCalls = 3, count = 3) {
  return heatmap
    .filter((c) => c.calls >= minCalls)
    .map((c) => ({ weekday: c.weekday, hour: c.hour, rate: c.connected / c.calls, calls: c.calls }))
    .sort((a, b) => b.rate - a.rate || b.calls - a.calls)
    .slice(0, count);
}
