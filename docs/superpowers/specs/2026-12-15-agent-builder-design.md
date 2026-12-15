# Phase G1: agent builder (design)

Date: 2026-12-15. Branch `feat/agent-builder` (from `feat/integrations`, PR #47).
Roadmap: section 8 of the OmniDimension parity plan (`~/.claude/plans/plan-all-the-things-snuggly-valiant.md`).
Phase G was split by the owner: G1 (this, the agent builder) first, G2 (numbers and developer tools) after.

## Intent

Match OmniDimension's agent builder and do better, so an owner can set up an AI employee quickly from a good
starting point, check it before customers reach it, and get help improving it inside the editor. Positioning stays
"AI Workforce OS", not a calling vendor.

## Goals

1. **Category templates.** Starting points that are full configurations (instructions, personality, goals,
   greeting, tools with settings, suggested channels), grouped by the marketplace categories
   (`packages/shared/src/marketplace.ts`: support, sales, scheduling, operations, hr, other).
2. **More knowledge file types.** Add MD, HTML, XLSX and PPTX to PDF, DOCX, TXT and CSV.
3. **`{{variables}}` in instructions.** Fill `{{name}}` tags in the employee's instructions (and the other prompt
   fields) from the conversation's known values, as greetings already do; show the editor which variables an
   employee uses ("import from the prompt").
4. **Text simulations.** Scenarios (a persona, a goal, what should happen) in which an AI plays the customer and
   chats with an employee version through the normal reply engine; graded by the workspace's evaluators.
   A failing or missing simulation run **warns** on Publish; it never blocks publishing (owner decision).
5. **Ask Avo in the editor.** Avo (the existing in-app assistant) gets the employee being edited and its recent
   failed conversations as context, and can propose changes to fields, shown as a diff the admin applies with one
   click. No new AI helper name (owner decision).
6. **Code view.** A per-employee snippet (curl, TypeScript `@workforce/sdk`, Python) with the real employee id
   filled in.
7. **Tags.** Free-text tags on employees and a tag filter on the Employees page (instead of folders).
8. **Rename Copilot to Sidekick** in every user-facing string (owner decision). Code, API routes, the `copilot`
   AI task key and database names stay as they are.

## Non-goals

- **Memory pools.** Customer memory is already per workspace, so every employee in a workspace shares it. The
  owner's need (two employees sharing memory) is already met. Not built.
- Voice simulations (real STT/TTS). Call quality is covered by the call event timeline.
- Folders, nested groups, per-tag permissions.
- A fourth visible AI helper; a hard publish gate; Avo writing to the database itself.
- Seeding the public marketplace with listings (templates live in code, see below).
- OCR for scanned files or images inside PPTX.

## Anti-goals

- A simulation must never have an outside effect: no booking on a real calendar, no email, SMS, WhatsApp, CRM
  write, webhook, call or workflow run. If in doubt, a tool returns a simulated result.
- Simulation and Avo traffic must not show up as real conversations (inbox, analytics, billing usage, webhooks).
  The existing `EVALUATION_CHANNEL` filter already excludes it everywhere; simulations reuse that channel.
- Avo's proposals must never be saved without the admin pressing Apply, and applying only fills the editor form;
  saving still creates a new immutable version as today.
- Renaming must not break the API, the SDKs or stored data.

## Constraints

- CLAUDE.md rules: Node type stripping outside the dashboard (no enums, `.ts` imports), `organizationId` and
  `workspaceId` from `guards()`, shadcn/ui only with theme tokens, lucide icons, `pnpm db:generate` after schema
  changes, employee versions immutable.
- Tests on the local Docker Postgres only, never Neon.
- Avo rate limit (`QUESTIONS_PER_HOUR`) and its read-only tools stay.

## Approaches considered

**Simulations.** (A, chosen) Text simulations: an AI caller model writes each customer turn and the employee
answers through `runTurn` on the evaluation channel, graded by the existing evaluators. Cheap (cents, seconds),
reuses regression datasets, runs and grading. (B) Voice simulations through real STT/TTS: catches hearing and
latency problems, but costs speech minutes, takes minutes per run and is flaky. Owner picked A.

**Editor helper.** (A, chosen) Fold into Avo: the editor passes the draft and Avo returns proposed field changes.
One AI name for helping with the app. (B) A separate panel and helper: more code and overlaps Avo. Owner picked A.

## Design

### 1. Templates

- `packages/shared/src/employee-templates.ts`: a typed list, each entry `{ key, category, industry?, name,
  description, icon (lucide name), config (EmployeeConfig fields), tools: [{ key, settings }], channels }`.
  Validated by the existing employee config schema in a test, so a template can never be invalid.
- About 12 templates across the 6 categories, written in plain language, India-aware where the category is
  (Hindi + English options). The existing 5 starter templates (`apps/dashboard/src/components/employees/
  starter-templates.ts`) become entries here; the Quick create cards read from the new list.
- Dashboard: a template gallery (category ToggleGroup filter, Card per template) on Quick create and on New
  employee. Choosing one fills the New employee form (like the describe generator's draft does), including tools;
  tools needing settings the template cannot know (phone numbers, URLs, sheet links) are added unconfigured and
  flagged, the same way the generator flags them.
- No API change needed beyond what New employee already calls.

### 2. Knowledge file types

- `KNOWLEDGE_KINDS` in `packages/shared/src/knowledge.ts` gains `md`, `html`, `xlsx`, `pptx`; the mime map in
  `apps/api/src/channels/service.ts` and the dashboard upload accept list follow.
- `packages/knowledge/src/parse.ts`:
  - `md`: text as is (headings kept; markdown is fine for the embedder).
  - `html`: strip `script`/`style`, tags to text with block elements as line breaks, decode entities. No new
    dependency unless a small, already-installed one fits.
  - `xlsx`: one section per sheet, rows as lines with the header row carried like CSV (`header`). Library:
    `read-excel-file` (already used by the dashboard; it has a Node entry) added to `@workforce/knowledge`.
  - `pptx`: a zip of XML; text from `ppt/slides/slideN.xml` `<a:t>` runs, one section per slide with
    `page = slide number` (so citations say "slide 3"). Needs a small zip reader (e.g. `fflate`); builder's call.
- Size limits and the plan's storage limit stay as for other uploads. A file that cannot be read fails with a reason,
  as today.

### 3. `{{variables}}` in instructions

- One render function (reuse `renderTemplate`/`placeholdersOf` from `packages/shared/src/marketplace.ts`, moved or
  re-exported to a neutral module) applied in `packages/agent-runtime/src/context.ts` to instructions,
  personality and goals when the system prompt is built.
- Values, in order of precedence: the conversation's stored variables (below), the call's context and
  `postCall.variables` passed at dial time (as greetings use), then built-ins: `customer_name`, `customer_phone`,
  `customer_email` (from the customer profile when known), `employee_name`, `today` (employee time zone), `channel`.
  Unknown or empty tags are removed, as greetings do, so the model never sees a raw `{{tag}}`.
- **Variables through the API (owner decision, option B).** `Conversation.variables Json?` (new column). The `/v1`
  send-message and stream requests accept an optional `variables` object (string keys matching `[a-z0-9_]{1,40}`,
  string/number/boolean values, at most 20 keys, each value at most 200 characters). The first message sets them;
  a later message's `variables` are merged over the stored ones (null deletes a key). Updated together: the public
  contract (`packages/shared/src/public-api.ts`), `GET /v1/openapi.json`, the TypeScript SDK (regenerated types,
  `employees.sendMessage`/stream options) and the Python SDK, and the SDK READMEs. Calls placed through
  `placeCall`/`/v1/calls/bridge` copy their `postCall.variables`/context into the call's conversation the same way, so
  one store is read for every channel. Web chat, WhatsApp and email get built-ins and any variables already stored on
  the conversation (no new input on those channels).
- Editor: under the instructions field, a line listing the variables used (`placeholdersOf`) and which are built-in;
  unknown ones get a hint that they are filled only when a call or API request provides them.
- Values are inserted as plain text; a value cannot add instructions beyond its own text (escape nothing, but cap
  each value at 200 characters and strip newlines).

### 4. Text simulations

Data (extends Phase 11, no parallel system):
- `EvalCase` gains a simulation kind: `source: "simulation"` plus `persona` (who the customer is, how they talk,
  language), `goal` (what they want), `expectations` (existing field: what should happen), `maxTurns` (default 8,
  cap 15). `messages` stays empty for simulations.
- Each employee gets a simulation set: reuse `AiEmployee.regressionSuite` (an `EvalDataset`) and allow simulation
  cases in it alongside replay cases. The Simulations card on the employee page lists, adds, edits and deletes them.
- `EvalRun` gains `kind` (`"replay"` default, or `"simulation"`); the `evaluation/dataset.run` handler loads only
  cases of the run's kind. Improvement baseline/candidate runs stay `replay` (unchanged behavior, and their
  "suite has no cases" check counts replay cases only); "Run simulations" starts a `simulation` run; the publish
  summary reads only `simulation` runs. (My call: avoids a second dataset link, since `EvalDataset.employeeId` is
  unique, and keeps improvement tests as fast and repeatable as today.)
- "Suggest scenarios": one model call that proposes 3-5 scenarios from the employee's config (happy path, an angry
  customer, an off-topic question, a request for a person, a Hindi/Hinglish speaker when the employee speaks it).
  The admin edits and saves them; nothing is saved without a press.

Runner (`runCase` in `workers/evaluation-worker/src/index.ts`):
- For a simulation case: loop up to `maxTurns`. The AI caller (task `evaluation`, system prompt = persona + goal +
  "reply as the customer only; write [END] when your goal is met or clearly impossible") writes the next customer
  message from the transcript so far; the employee answers through `runTurn` exactly as replays do. Stop on `[END]`,
  on a handoff, or at `maxTurns`.
- Tools: unlike replays (no tools), the employee version's granted tools are **offered**, and every tool call is
  answered by a simulated executor: it validates the input against the tool's schema (so bad calls still fail
  realistically) and returns a plausible fake success (e.g. a booked slot, "sent") marked `simulated: true`,
  never touching the real tool. This lets simulations check that the employee calls the right tool. Tool calls are
  recorded on the conversation as usual.
- No customer memory is read or written; handoffs notify no one (as replays).
- Grading: unchanged (`createEvaluation` + `runEvaluation`), with the case's expectations given to the graders.

Running and the publish warning:
- "Run simulations" on the Simulations card runs the set against the employee's current draft version (admins;
  costs money, so a confirmation shows an estimate of model calls).
- Cost: every model call (AI caller, employee, graders) already writes an `AiUsage` row, and the meter bills those
  to the organization at cost x (1 + markup) on platform providers, or the organization pays its vendor on its own
  key; only conversation/message counts exclude the evaluation channel. So simulations are billed like other model
  use, and the platform does not absorb them. Added guard (my call): at most one running simulation run per
  employee and 10 simulation runs an hour per workspace (429 after), at most 20 simulation cases per employee.
- Publish dialog: shows the newest finished run for the version being published: passed/failed counts and links to
  the failed transcripts. If there are failures, or no run for this version, an Alert warns; the Publish button
  stays enabled (warn only). If the employee has no simulations, a one-line hint suggests adding some.

### 5. Ask Avo in the editor

- `assistantRequestSchema` gains an optional `employee: { id, draft }`, where `draft` is the form's current fields
  (instructions, personality, goals, greeting, language, etc.), size-capped.
- When present, the system prompt adds the draft and the employee's recent failed evaluations (newest 5 failure
  findings with quoted evidence, read server-side with the existing scope; no new route), and Avo gets one more
  tool: `propose_changes({ changes: { field: newValue }[], reason })`. Allowed fields are a fixed list of text
  fields; values are validated against the employee config schema.
- The reply carries `proposal` alongside `reply` and `navigate`. The dashboard shows it as a per-field diff (reuse
  the line diff from Compare versions) with Apply (fills the form, does not save) and Dismiss.
- Same rate limit and model task (`assistant`); the Ctrl+K path stays as is.
- How people find it (owner asked; kept in G1 by the owner): every entry opens the existing Avo window with the
  editor context attached.
  1. An "Ask Avo to improve" button (Sparkles icon) in the employee editor header, next to Save.
  2. When the employee has recent failed evaluations, an Alert at the top of the editor names the count and the
     evaluator, quotes one finding, and has "Ask Avo to fix", which opens Avo with "Fix the latest failures" typed.
  3. Each failed simulation (Simulations card and the Publish warning) has "Ask Avo to fix", sending that case's
     transcript and grade as the question's context.
  4. When opened on the editor, Avo's empty state shows one line ("I can change this employee's draft. Try:") and
     3-4 suggestion chips (shadcn/AI Elements Suggestion): "Fix the latest failures" (only when there are failures),
     "Shorter greeting", "Add Hindi + English" (only when the employee is English-only), "Sound friendlier".

### 6. Code view

- On the employee page, a "Code" card (Tabs: curl, TypeScript, Python), generated in the dashboard from the
  employee id and the live config: send a message, stream a reply, place a call (if it has a phone number),
  bridge a call. Uses the real `/v1` routes and SDK method names; a test checks every snippet's method exists in
  `@workforce/sdk`. The API key is shown as `wfk_...` with a link to Settings > API Keys.

### 7. Tags

- `AiEmployee.tags String[]` (default empty), max 10 tags of up to 32 characters, lower-cased and trimmed. Not part
  of the immutable version (it is organization of the list, not behavior), edited directly by admins.
- Employees page: tags shown in the table, a tag filter (ToggleGroup or a combobox when there are many), tag editing
  in the row menu and on the employee page. `GET .../employees` takes `tag`. `/v1` employees expose `tags` read-only.

### 8. Rename Copilot to Sidekick

- Every user-facing string in the dashboard (inbox panel, buttons, Analytics labels, Model routing task label,
  empty states), Avo's page guide (`APP_GUIDE` in `apps/api/src/assistant.ts`), and docs a user reads.
- Unchanged: `/copilot` routes, the `copilot` AI task key, `CopilotSuggestion`-style table and field names,
  `packages/agent-runtime/src/copilot.ts`, internal identifiers.

## Testing

- Shared: every template validates against the employee schema; `placeholdersOf` and the instruction render
  (unknown tags removed, values capped, newlines stripped).
- Knowledge: one small fixture per new type (md, html, xlsx with two sheets, pptx with two slides) parsed to the
  expected sections and slide numbers.
- Simulations (`quality.test.ts` or a new `simulation.test.ts`, fake model): a scenario runs to `[END]`, stops at
  `maxTurns`, the simulated executor answers a granted tool without side effects (no CalendarEvent row, no email
  sent), an ungranted tool is not offered, the conversation is on the evaluation channel and absent from the inbox,
  grading receives the expectations, the publish summary reports failures and "no run" correctly.
- Avo: a request with `employee` includes the draft; `propose_changes` with a disallowed field or invalid value is
  refused; another organization's employee id is 404.
- Variables API (`developer.test.ts`): `variables` set on the first message reach the prompt, merge and delete on
  later messages, invalid keys/oversized values 400, another organization's conversation unaffected; the SDK's
  generated types equal the contract's.
- Tags: validation, filter, scoping. Dashboard: tag filter, code snippets match SDK methods, Sidekick strings.

## Decided by the owner

- Text simulations (not voice); failures warn only, never block publishing.
- The editor helper is Avo, not a new helper.
- Copilot is renamed Sidekick in the UI.
- No memory pools: workspace-wide memory already shares between the owner's two employees.
- `{{variables}}` can also be passed through the `/v1` API and are stored on the conversation (option B).

## My calls (the owner can override)

- Templates live in code, not as marketplace listings.
- Tags instead of folders; tags are not versioned.
- Simulations offer the granted tools with a simulated executor, instead of no tools as replays do.
- Simulations use the existing evaluation channel, datasets, runs and graders.
- Rename is UI-only.

## Left to the builder

- Exact template texts and how many per category.
- The zip reader for PPTX, and the HTML to text method (prefer no new dependency).
- The simulated executor's fake results per tool.
- Layout details of the Simulations card, the publish warning and the diff view, within shadcn/ui.
