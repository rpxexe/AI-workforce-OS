# Campaigns (Phase E of the OmniDimension parity roadmap)

Date: 2026-12-14. Roadmap: section 5 of `~/.claude/plans/plan-all-the-things-snuggly-valiant.md`.
Builds on call lists (`docs/superpowers/specs/2026-12-05-call-lists-and-call-log-design.md`) and the post-call
analysis of Phase B (`leadStatus` on every analyzed call).

## Goal

A call list becomes a campaign: any sheet column reaches the employee, contacts can be added while it runs, retries
follow the lead status and the best calling hours, numbers are protected from spam flags, and spend has an estimate
and a cap. Everything is decided in code by the sweep, never by the model.

## What is built

| Feature | How |
|---|---|
| Any column becomes a variable | `CallListEntry.data` (JSON, up to 7 keys `^[a-z][a-z0-9_]{0,39}$`, values clipped to 200 chars). The wizard offers every unmatched column with a header; the key is the header in snake case. The sweep sends `data` with `customer_name`, `location`, `budget` as the call's `context` (max 10 keys). `placeCall` now remembers every context key on the customer (unknown keys as `lead` facts), so our own runtime recalls them, and the greeting can use `{{key}}`. |
| Number pool + spam spreading | Rotation stays. New `CallList.dailyCapPerNumber`: a number places at most that many calls in any 24 hours, counting every call from it (all lists, all sources). A capped number is skipped; with none free the list waits. |
| Concurrency per number and per list | `maxConcurrent` (per number) stays; new `CallList.maxInFlight` caps calls in flight for the whole list. |
| Dynamic campaign | `POST /workspaces/:ws/call-lists/:id/entries` and `POST /v1/call-lists/{id}/entries` (scope `calls:write`, idempotent), body `{ rows: [{ phone, name?, location?, budget?, data? }] }` (1-500). Rows go through the same checks as a new list (invalid, duplicate in the list, answered recently, known invalid). A completed list goes back to running. `GET /v1/call-lists` lists them. SDKs: `callLists.list`, `callLists.addEntries`. Workflows: new **Add to call list** node (`call_list`: list, phone, name, extra details). Canceled lists refuse. |
| Retry ladder | `CallList.retryMinutes Int[]`: wait before try 2, 3, ...; the last value repeats; empty uses `retryAfterMinutes`. Dashboard: "Longer each try (1 h, 4 h, 24 h)". |
| Retry on no conversation | `CallList.retryNoConversation`: a reached call whose lead status is `no_conversation` counts as not reached (reason `no_conversation`) and is retried while tries are left. |
| Best-time retry | `CallList.bestTimeRetry`: the retry time is moved to the best hour in the 24 hours after the earliest retry time, inside the calling window, ranked by the organization's outbound connect rate per weekday and hour over the last 30 days (cells with fewer than 3 calls use the overall rate). Pure function `bestRetryAt`, tested. |
| Auto-reschedule | `CallList.rescheduleCallbacks` (on by default): a reached call with lead status `callback` puts the row back once more (reason `callback`, at most 2 times per row, `CallListEntry.rescheduled`) at least 18 hours later (best time when on). Skipped when the employee already booked a callback with `schedule_callback` during that call: the callback sweep places that one. |
| Skip invalid numbers everywhere | New `InvalidNumber` (organization, phone, reason, callId). Written when a list call ends with lead status `wrong_number` or fails with a provider error that says the number is invalid. Rows with such a number are skipped (`invalid_number`) in every list of the organization, at creation, when added and before dialing. |
| Cost estimate | `POST /workspaces/:ws/call-lists/estimate { calls, maxAttempts }` returns `{ usdPerMinute, minutesPerCall, usd }` (price per call minute with the markup, the organization's average outbound talk time over 30 days, default 2 minutes; tries beyond the first counted at a third). `usd: null` when no call price is configured. Shown in the wizard preview. |
| Budget cap | `CallList.budgetUsd`: spend = billed minutes of the list's calls x price. At or over the cap the list pauses with a reason; raising the budget (PATCH) and resuming continues. Detail shows `spentUsd`. |

The analysis arrives after the call ends, so a reached row settles as reached at once. A follow-up pass in the same
sweep then looks at reached rows whose call was analyzed in the last hour (running lists, and lists finished in the
last hour) and applies the lead status: wrong number, no conversation, callback. A requeued row reopens a finished list.

## Not built (later or never)

- A "model decides" retry beyond the lead status: the lead status is already the model's verdict.
- Calendar callbacks created from the lead status: there is no time to book; the row is re-queued instead.
- Removing a number from the invalid list in the dashboard (only in the database for now).
- A dashboard form to add rows to an existing list (API and workflows only).

## Data

Migration `20261214090000_campaigns`:
- `CallList`: `retryMinutes Int[] default []`, `retryNoConversation Boolean default false`, `bestTimeRetry Boolean default false`,
  `rescheduleCallbacks Boolean default true`, `dailyCapPerNumber Int?`, `maxInFlight Int?`, `budgetUsd Float?`.
- `CallListEntry`: `data Json?`, `rescheduled Int default 0`.
- `InvalidNumber`: `@@id([organizationId, phone])`, `reason`, `callId?`, `createdAt`.

## Tests

- `call-list-shared.test.ts` (no DB): `bestRetryAt`, `retryDelay`, row `data` keys.
- `call-lists.test.ts` (DB): retry ladder, no-conversation retry, callback reschedule, invalid number skipped in another
  list, daily cap, list cap, budget pause, adding rows to a running and a completed list.

## Tasks

1. Schema + migration + `pnpm db:generate`.
2. Shared: schemas (`createCallListSchema`, `addCallListRowsSchema`, estimate), `bestRetryAt`, `retryDelay`.
3. Sweep: settle with lead status, caps, budget, invalid numbers, context from `data`.
4. Routes: create/entries/estimate/patch budget; `/v1` routes, SDK (TS, Python).
5. `placeCall` remembers every context key.
6. Workflow node `call_list`.
7. Dashboard: wizard (columns, campaign settings, estimate), detail (spend, settings).
8. Tests, STATUS.md, DECISIONS.md.
