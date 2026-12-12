# Phase B: post-call intelligence and deliveries

Roadmap: `~/.claude/plans/plan-all-the-things-snuggly-valiant.md`, section 2 (foundations F3 and F4). The owner said on
2026-12-12 to build it as the plan says, all eight delivery targets included.

## Why

The owner's own system decides who follows up on a lead. After every call it needs:
- the summary
- the lead status
- the sentiment
- the details the caller gave

These must be decided by code after the call, not left to the model calling a tool during it. OmniDimension offers
some of this as paid extras, set up per delivery.

## What it does

When a call ends (AI or bridge), one pipeline runs:

1. **Analysis.** One model call (the new `post_call` task, so it can have its own cheaper model policy) reads the
   transcript and writes these on the `Call`:
   - `summary`
   - `sentiment`: positive, negative, neutral or mixed
   - `sentimentTrend`: improving, steady or worsening
   - `leadStatus`: interested, not interested, callback, wrong number or no conversation
   - `variables`: the employee's variable list, each value typed and validated

   Code checks every value; the model's output is never trusted as is:
   - A number must parse as a number.
   - A date must be YYYY-MM-DD.
   - A choice must be one of its options.
   - A value that fails becomes `null`.

   Calls with no customer speech get `no_conversation` without a model call. Bridge calls follow the number's
   `bridgeAfterCall` setting: only "summary" is analyzed.
2. **Deliveries.** Every enabled destination of the call's employee whose filters match gets one delivery row.
   - A delivery is retried with backoff (1 min up to 24 h, 8 attempts) and logged on its row.
   - Filters: call outcome, direction (send-for), lead status.
   - Each destination chooses what it includes: summary, transcript, variables, recording link.
3. **Workflows.** Published workflows whose trigger is "When a call ends" (optionally for one employee) start with the
   call as `{{trigger.*}}`.
4. **call.completed** (the public webhook) now waits for the analysis, at most 15 minutes after the call ends. It
   carries `summary`, `sentiment`, `sentimentTrend`, `leadStatus` and `variables` for every call.

### Per employee, per call

- The variable list is part of the employee's versioned configuration (`postCall.variables`, up to 20). It is edited
  on the employee form ("After each call").
- Destinations are per employee and are not versioned: they hold credentials, like phone numbers and channels.
- At dial time (`POST /calls` and `/v1/calls/bridge`), `postCall` can change one call's analysis:
  - `variables` replaces the employee's list for that call.
  - `destinationIds` limits deliveries to those destinations.
  - `language` sets the language the summary is written in.
  - `metadata` comes back unchanged, as in Phase A.

### Delivery targets (F4)

| Type | Sends | Credentials |
|---|---|---|
| webhook | signed POST (Standard Webhooks, as `/developer/webhooks`), event `call.analyzed` | signing secret, sealed, shown once |
| email | a plain report to up to 10 addresses, through the workspace's email provider | none |
| slack | a message to a Slack incoming-webhook URL | the URL, sealed |
| sheets | one row per call, POSTed as JSON to a Google Apps Script web app that appends it (script shown in the dashboard) | the URL, sealed |
| crm | the caller upserted in HubSpot or Salesforce, picked from the organization's CRM connections, with the analysis as a note | the connection |
| whatsapp | a report through the employee's WhatsApp channel, to up to 10 numbers | the channel |
| sms | a report from one of the workspace's numbers, to up to 10 numbers, with an optional DLT template id for India | the number |

Email, SMS and WhatsApp remember which recipients already got the report, so a retry sends only to those that
failed.

## Calls I made (no answer from the owner needed; change any)

- **Sheets through Apps Script, not OAuth.** The Google OAuth client we have is for Calendar. Adding a Sheets scope
  means Google's verification for a sensitive scope and reconnecting every calendar. The Apps Script URL works today
  with no verification. Marked `shortcut:`; the upgrade path is a Google Sheets OAuth connection.
- **Slack through incoming webhooks**, not a Slack app: no OAuth, and enough to post into a channel.
- **One `crm` type** covers HubSpot and Salesforce: the destination names the connection.
- **The pipeline is found by a sweep, then run as a job.** Every minute a sweep claims ended calls that are not
  analyzed yet and queues `call/ended`. A sweep catches every way a call ends (session end, provider status, bridge
  processing, failed dials) without hooking each one.
  - A claimed call whose job never finishes is left alone. `call.completed` still goes out after 15 minutes.
  - Marked `shortcut:`.
- **SMS is not metered separately** for these reports. It goes through the same sender as the `send_sms` tool and is
  logged as a ChannelMessage.

## Non-goals (later phases)

- Grading of every call, CQS, an "Interested calls" view: Phase D.
- Campaign retries driven by the lead status: Phase E.
- Zoho, Instantly, Genesys, Zapier/Make/n8n: Phase F. Webhook covers Zapier/Make/n8n today.
- SDK methods and MCP tools for destinations: Phase G (F6).

## Tests

- Analysis parsing: each variable type, invalid values become null, unknown keys dropped, statuses and sentiments
  checked.
- Pipeline on the local database:
  - analysis stored
  - filters choose destinations
  - each target sends the right thing
  - a failed attempt is retried on backoff and gives up after the last attempt
  - recipients already sent are skipped
  - `call_ended` workflows start once
