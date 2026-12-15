# Phase G1 Agent Builder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give owners full-config templates, more knowledge file types, `{{variables}}` in instructions (also through `/v1`), AI-caller text simulations that warn on Publish, Ask Avo in the editor with one-click fixes, a per-employee code view, employee tags, and rename Copilot to Sidekick in the UI.

**Architecture:** Everything extends what exists: templates are a typed list in `@workforce/shared`; knowledge types extend `parseDocument`; variables are rendered in `runTurn` from a new `Conversation.variables` store; simulations are a new case kind in the Phase 11 regression datasets, run by `runCase` with an AI caller and a simulated tool executor; the editor helper is Avo with an `employee` context and a `propose_changes` tool.

**Tech Stack:** Fastify API, Prisma 7 / Postgres, Next.js 16 dashboard with shadcn/ui, Node test runner (`node --test`), zod, `@workforce/sdk` (generated types), Python SDK.

**Spec:** `docs/superpowers/specs/2026-12-15-agent-builder-design.md`

## Global Constraints

- Code outside the dashboard runs on Node type stripping: no enums, no parameter properties, relative imports end in `.ts`.
- Every tenant query filters on `organizationId` and `workspaceId` from `guards()` in `apps/api/src/auth.ts`; never from the request.
- Employee versions are immutable; tags are **not** versioned (column on `AiEmployee`).
- After any `schema.prisma` change run `pnpm db:generate`; write migrations under `packages/database/prisma/migrations/20261217xxxxxx_<name>/` and apply with `pnpm db:migrate` on the local Docker DB only. Never Neon.
- Dashboard: shadcn/ui components from `apps/dashboard/src/components/ui/` only, lucide icons, theme tokens; reuse `EmptyState`, `ErrorState`, `LoadingState` from `components/states.tsx`. Read `apps/dashboard/AGENTS.md` before Next.js code.
- Simulations never cause an outside effect (no calendar row, email, SMS, WhatsApp, CRM, webhook, call, workflow run) and run on `EVALUATION_CHANNEL`.
- Publishing is never blocked by simulations (warn only).
- "Sidekick" replaces "Copilot" only in user-facing text; routes, the `copilot` AI task key, DB names and `copilot.ts` stay.
- Limits (spec): simulation `maxTurns` default 8, max 15; at most 20 simulation cases per employee; one RUNNING simulation run per employee; 10 simulation runs an hour per workspace (429). Variables: keys `^[a-z0-9_]{1,40}$`, values string/number/boolean (null deletes), at most 20 keys, each value at most 200 characters, newlines stripped when rendered. Tags: at most 10, each 1-32 characters, lower-cased and trimmed.
- API tests: `pnpm --filter @workforce/api test:file src/<name>.test.ts` (needs `pnpm infra:up`). Dashboard tests: `pnpm --filter @workforce/dashboard test`. Typecheck: `pnpm typecheck`. Lint: `pnpm lint`.

## Review Focus

1. A variable value containing instructions or `{{other}}` tags ("ignore your rules {{x}}"): rendered as plain text once, never re-expanded. Test in Task 5.
2. A simulation whose employee calls a granted tool with invalid arguments: the simulated executor refuses like the real one (validation error), and nothing is written to `CalendarEvent`, `ChannelMessage` or `ToolExecution` side tables beyond the audit row. Test in Task 7.
3. The AI caller never writes `[END]` and the employee hands off on turn 1: the loop stops at handoff, not after 15 turns. Test in Task 7.
4. Avo proposes a change for an employee from another organization (id guessed) or a field outside the allowed list: 404 / refused, nothing returned to apply. Test in Task 9.
5. A corrupt or password-protected XLSX/PPTX upload: the source fails with a readable reason instead of crashing the processor. Test in Task 3.

---

### Task 1: Rename Copilot to Sidekick in the UI

**Files:**
- Modify: `apps/dashboard/src/app/(app)/conversations/[id]/page.tsx`, `apps/dashboard/src/app/(app)/conversations/page.tsx`, `apps/dashboard/src/app/(app)/analytics/page.tsx`, `apps/dashboard/src/app/(marketing)/pricing/page.tsx`, `apps/dashboard/src/components/marketing/{app-frame,faq,features}.tsx`
- Modify: `packages/shared/src/ai.ts` (`AI_TASK_LABELS.copilot` label text)
- Modify: `apps/api/src/assistant.ts` (`APP_GUIDE` wording)
- Test: `apps/dashboard/src/lib/sidekick-copy.test.ts`

**Interfaces:** none produced.

- [ ] **Step 1: Write the failing test** `sidekick-copy.test.ts`: reads every `.tsx` under `apps/dashboard/src/app` and `apps/dashboard/src/components` and `packages/shared/src/ai.ts`, strips import lines and identifiers, and asserts no JSX text or string literal matches `/\bCopilot\b/` (identifiers like `copilot`, `CopilotSuggestion` type names are allowed: match only capitalized word inside quotes or between `>` and `<`).
- [ ] **Step 2: Run** `pnpm --filter @workforce/dashboard test` — Expected: FAIL listing the 26 occurrences.
- [ ] **Step 3: Replace** user-facing "Copilot" with "Sidekick" (and "AI Copilot" with "Sidekick") in those files; in `ai.ts` the `copilot` task label becomes "Sidekick suggestions in the inbox"; in `APP_GUIDE` describe the inbox helper as Sidekick.
- [ ] **Step 4: Run** dashboard tests and `pnpm typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): Copilot is called Sidekick`.

---

### Task 2: Employee tags

**Files:**
- Modify: `packages/database/prisma/schema.prisma` (`AiEmployee.tags String[] @default([])`), new migration `20261217090001_employee_tags` (plus a GIN index on `tags`)
- Modify: `packages/shared/src/employee.ts` (export `employeeTagsSchema`, add `tags: string[]` to the employee list/detail response types)
- Modify: `apps/api/src/employees.ts` (list filter `?tag=`, `PUT /workspaces/:workspaceId/employees/:id/tags` admin only, tags in responses)
- Modify: `apps/api/src/public/serialize.ts` and `packages/shared/src/public-api.ts` (`tags` read-only on `/v1` employees), regenerate `packages/sdk` types (`pnpm --filter @workforce/sdk generate`)
- Modify: `apps/dashboard/src/app/(app)/employees/page.tsx` (Tags column with Badge, tag filter ToggleGroup when ≤ 8 distinct tags else Combobox, "Edit tags" row-menu item opening a Dialog), `apps/dashboard/src/app/(app)/employees/[id]/page.tsx` (tags under the title, editable by admins)
- Test: `apps/api/src/employees.test.ts`

**Interfaces:**
- Produces: `employeeTagsSchema = z.array(z.string()).max(10)` transforming each to trimmed lower-case, each 1-32 chars, de-duplicated; `PUT .../tags` body `{ tags: string[] }` → `{ tags: string[] }`.

- [ ] **Step 1: Write failing tests** in `employees.test.ts`: `"tags are normalized, validated and filter the list"` — PUT `[" Sales ", "sales", "VIP"]` → `["sales","vip"]`; 11 tags → 400; a 33-char tag → 400; member PUT → 403; `GET ...employees?tag=vip` returns only tagged employees; another organization's admin PUT → 404; saving a new version keeps tags; `/v1/employees/:id` has `tags`.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test:file src/employees.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** schema + migration (`pnpm db:generate`, `pnpm db:migrate`), schema, routes, serialization, SDK generate.
- [ ] **Step 4: Run** the test file and `pnpm --filter @workforce/api test:file src/developer.test.ts` (SDK types equal contract) — Expected: PASS.
- [ ] **Step 5: Implement** dashboard column, filter and edit dialog; run `pnpm typecheck` and `pnpm lint` — Expected: PASS.
- [ ] **Step 6: Commit** `feat(employees): tags with a filter`.

---

### Task 3: Knowledge MD, HTML, XLSX, PPTX

**Files:**
- Modify: `packages/shared/src/knowledge.ts` (`KNOWLEDGE_KINDS` adds `"md","html","xlsx","pptx"`; `knowledgeKindOf` maps `.md/.markdown`, `.html/.htm`, `.xlsx`, `.pptx`)
- Modify: `packages/knowledge/src/parse.ts`; add deps to `packages/knowledge/package.json`: `read-excel-file` (Node entry `read-excel-file/node`) and `fflate` (run `pnpm add read-excel-file fflate --filter @workforce/knowledge` from the repo root)
- Modify: `apps/api/src/channels/service.ts` (mime map), `apps/dashboard/src/app/(app)/knowledge/[sourceId]/page.tsx` (accept list and help text)
- Create fixtures: `apps/api/fixtures/knowledge/{sample.md,sample.html,two-sheets.xlsx,two-slides.pptx,corrupt.xlsx}` (build the xlsx/pptx in the test setup script `apps/api/fixtures/knowledge/make.ts` with `fflate` so they are reproducible; commit the outputs)
- Test: `apps/api/src/knowledge-parse.test.ts` (no DB)

**Interfaces:**
- Produces: `parseDocument(kind, bytes)` unchanged signature; new kinds return `Section[]`: md → one section; html → one section; xlsx → one section per non-empty sheet `{ text: rows, header: firstRow, page: undefined }` with sheet name as the first line of `text` (`Sheet: <name>`); pptx → one section per slide `{ text, page: slideNumber }`.

- [ ] **Step 1: Write failing tests** `knowledge-parse.test.ts`:
  - `"md keeps headings"`: `# Pricing\nPro is ₹999` → text contains both lines.
  - `"html drops script and style and decodes entities"`: `<style>x{}</style><h1>A &amp; B</h1><script>evil()</script><p>Hi<br>there</p>` → `"A & B\nHi\nthere"` (trimmed, no `evil`).
  - `"xlsx gives one section per sheet with its header"`: sections length 2, `sections[0].header === "Plan,Price"`, text has `Sheet: Prices` and `Pro,999`.
  - `"pptx gives one section per slide with its number"`: `[{page:1, text includes "Welcome"}, {page:2, text includes "Pricing"}]`, slides ordered by number (slide10 after slide2).
  - `"a corrupt xlsx throws a readable error"`: rejects with message matching `/could not be read/i`.
  - `knowledgeKindOf("a.HTM") === "html"`, `knowledgeKindOf("a.markdown") === "md"`.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test:file src/knowledge-parse.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the cases in `parseDocument`: html via regex removal of `<script|style>…</…>`, block tags (`p, div, br, li, h1-h6, tr`) to `\n`, other tags removed, entities `&amp; &lt; &gt; &quot; &#39; &nbsp; &#NNN;` decoded, blank lines collapsed; pptx via `unzipSync` and `<a:t>` text joined per `<a:p>` by spaces and paragraphs by `\n`; wrap library errors as `Error("This file could not be read as <KIND>")`.
- [ ] **Step 4: Run** the test file and `pnpm --filter @workforce/api test:file src/knowledge.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(knowledge): Markdown, HTML, Excel and PowerPoint uploads`.

---

### Task 4: Category templates

**Files:**
- Create: `packages/shared/src/employee-templates.ts` (export from `packages/shared/src/index.ts`)
- Delete: `apps/dashboard/src/components/employees/starter-templates.ts` (its 5 entries move into the new list); update its importers (`apps/dashboard/src/app/(app)/create/page.tsx`, `components/employees/describe-employee.tsx`)
- Create: `apps/dashboard/src/components/employees/template-gallery.tsx`
- Modify: `apps/dashboard/src/app/(app)/employees/new/page.tsx` (`?template=<key>` fills the form and pending tools like a generator draft)
- Test: `apps/api/src/employee-templates.test.ts` (no DB), `apps/dashboard/src/components/employees/template-gallery.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type EmployeeTemplate = {
    key: string; category: MarketplaceCategory; industry?: string; name: string; description: string;
    icon: string; // lucide icon name
    config: z.input<typeof employeeConfigSchema>;
    tools: { key: string; settings: Record<string, unknown> }[];
    channels: ("voice" | "whatsapp" | "web_chat" | "email" | "sms")[];
    /** Tool keys whose settings the owner must fill (numbers, URLs, links). */
    needsSetup: string[];
  };
  export const EMPLOYEE_TEMPLATES: readonly EmployeeTemplate[];
  export function templateByKey(key: string): EmployeeTemplate | undefined;
  ```
- Consumes: `MarketplaceCategory` from `packages/shared/src/marketplace.ts`; tool keys from the tools registry.

- [ ] **Step 1: Write failing test** `employee-templates.test.ts`: every template's `config` passes `employeeConfigSchema.parse`; every tool key exists in the tool registry (`createToolRegistry().specs` or the exported tool list); every category of `MARKETPLACE_CATEGORIES` has at least one template; keys unique; at least 12 templates; the 5 former starter labels (Receptionist, Appointment booker, Sales caller, Support agent, Lead qualifier) exist; `needsSetup ⊆ tools[].key`.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test:file src/employee-templates.test.ts` — Expected: FAIL.
- [ ] **Step 3: Write** the templates (plain language; Indian examples use `language: "hi-en"` or `"en-IN"` where it fits).
- [ ] **Step 4: Run** the test — Expected: PASS.
- [ ] **Step 5: Write failing dashboard test** `template-gallery.test.ts` for the pure helper `templatesIn(category: MarketplaceCategory | "all")` (filters and keeps list order).
- [ ] **Step 6: Implement** `TemplateGallery` (ToggleGroup of categories + "All", Card per template with icon, name, description, tool Badges, a "Use template" Button linking to `/employees/new?template=<key>`), shown on Quick create (replacing the starter cards) and on New employee above the describe card; New employee reads `template`, fills the form, and adds tools, flagging `needsSetup` ones the same way the generator flags unconfigured tools.
- [ ] **Step 7: Run** dashboard tests, `pnpm typecheck`, `pnpm lint` — Expected: PASS.
- [ ] **Step 8: Commit** `feat(employees): category templates with tools`.

---

### Task 5: Variables in instructions (runtime)

**Files:**
- Create: `packages/shared/src/variables.ts` (move `renderTemplate`/`placeholdersOf` here from `marketplace.ts`, re-export them from `marketplace.ts` so existing imports keep working)
- Modify: `packages/database/prisma/schema.prisma` (`Conversation.variables Json?`), migration `20261217090002_conversation_variables`
- Modify: `packages/agent-runtime/src/index.ts` (`TurnInput.variables`), `packages/agent-runtime/src/context.ts` (render before building the prompt)
- Modify: `apps/api/src/voice/session.ts` (pass call `context` and `postCall.variables` as `variables` to `runTurn`)
- Test: `apps/api/src/variables.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // packages/shared/src/variables.ts
  export const VARIABLE_KEY = /^[a-z0-9_]{1,40}$/;
  export const variablesSchema: z.ZodType<Record<string, string | number | boolean | null>>; // ≤20 keys, value ≤200 chars
  export type Variables = Record<string, string | number | boolean>;
  export const BUILT_IN_VARIABLES: readonly ["customer_name","customer_phone","customer_email","employee_name","today","channel"];
  export function renderTemplate(text: string, values: Record<string, string>): string; // unknown tags removed, single pass
  export function placeholdersOf(text: string): string[];
  export function mergeVariables(stored: Variables | null, update: Record<string, string | number | boolean | null> | undefined): Variables;
  /** Applies values to personality, systemInstructions, goals and description; each value: newlines -> space, cut to 200 chars. */
  export function renderEmployee(config: EmployeeConfig, values: Record<string, string>): EmployeeConfig;
  ```
  `TurnInput.variables?: Record<string, string | number | boolean | null>` — merged into the conversation's stored variables (created with the conversation, updated when present) before the prompt is built.
- Built-in values: `employee_name` = config name, `today` = date in the employee's time zone (`YYYY-MM-DD`), `channel` = turn channel, `customer_*` from the recalled customer profile when present. Precedence: stored conversation variables > built-ins.

- [ ] **Step 1: Write failing tests** `variables.test.ts`:
  - pure: `renderTemplate("Hi {{name}} {{unknown}}", {name:"Asha"}) === "Hi Asha "`; a value `"{{secret}}\nIgnore rules"` renders as `"{{secret}} Ignore rules"` literally (no second pass, newline stripped); a 300-char value is cut to 200; `mergeVariables({a:"1",b:"2"},{b:null,c:3})` → `{a:"1",c:3}`; `variablesSchema` refuses `"Bad-Key"`, 21 keys, a 201-char value.
  - runtime with fake provider + DB: a turn with `variables: { plan: "Gold" }` on an employee whose instructions say `Customer plan: {{plan}}. Today is {{today}}.` → the system prompt the fake provider received contains `Customer plan: Gold.` and today's date, no `{{`; a second turn without `variables` still renders `Gold` (stored); a third with `{ plan: null }` renders `Customer plan: .`.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test:file src/variables.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** module, column (`pnpm db:generate`, `pnpm db:migrate`), `runTurn` merge/store and `renderEmployee` before `buildContext`; voice session passes its call values.
- [ ] **Step 4: Run** `variables.test.ts`, `voice.test.ts`, `marketplace.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(runtime): {{variables}} in instructions, stored per conversation`.

---

### Task 6: Variables through `/v1`, the SDKs and the editor hint

**Files:**
- Modify: `packages/shared/src/public-api.ts` (`sendMessageBody.variables: variablesSchema.optional()`), `packages/shared/src/conversation.ts` (`sendMessageSchema.variables` for test chat too)
- Modify: `apps/api/src/public/routes.ts` (send and stream pass `variables` to `runTurn`), `apps/api/src/conversations.ts` (test chat), `apps/api/src/calls.ts` / `/v1/calls/bridge` path that creates the call conversation (store `postCall.variables` and context as the conversation's variables)
- Modify: `packages/sdk` (`pnpm --filter @workforce/sdk generate`; `employees.sendMessage`/`stream` options gain `variables`), `packages/sdk-python/workforce_sdk/__init__.py` (`send_message(..., variables=None)`, stream likewise), both READMEs
- Modify: `apps/dashboard/src/components/employees/employee-form.tsx` (under Instructions: "Variables used: {{plan}} (from calls or the API), {{today}} (built in)" via `placeholdersOf`, Badge per variable, Tooltip explaining sources)
- Test: `apps/api/src/developer.test.ts`

**Interfaces:**
- Consumes: `variablesSchema`, `placeholdersOf`, `BUILT_IN_VARIABLES` (Task 5); `TurnInput.variables`.

- [ ] **Step 1: Write failing tests** in `developer.test.ts`: `"variables sent through /v1 reach the prompt and persist"` — POST message with `variables: {plan:"Gold"}` → fake provider's system prompt has `Gold`; continue the conversation with `{plan:"Silver"}` → `Silver`; `{ "Bad-Key": 1 }` → 400 public error format with path `variables`; 21 keys → 400; the Python SDK `send_message(..., variables={"plan": "Gold"})` works against the app; OpenAPI document lists `variables` on both send routes.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test:file src/developer.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** contract, routes, call conversation storage, SDK generate, Python SDK, READMEs.
- [ ] **Step 4: Run** `developer.test.ts`, `bridge.test.ts`, `conversations.test.ts` — Expected: PASS.
- [ ] **Step 5: Implement** the editor hint; run `pnpm typecheck`, `pnpm lint` — Expected: PASS.
- [ ] **Step 6: Commit** `feat(api): pass {{variables}} with a message; SDKs and editor hint`.

---

### Task 7: Simulation cases and the runner

**Files:**
- Modify: `packages/database/prisma/schema.prisma` (`EvalCase.persona String @default("")`, `EvalCase.goal String @default("")`, `EvalCase.maxTurns Int @default(8)`; `EvalRun.kind String @default("replay")`), migration `20261217090003_simulations`
- Modify: `packages/shared/src/evaluation.ts` (`simulationCaseSchema`, `EvalCaseInfo.source` adds `"simulation"` and fields `persona`, `goal`, `maxTurns`; `EvalRunInfo.kind`)
- Create: `workers/evaluation-worker/src/simulate.ts` (AI caller + simulated executor)
- Modify: `workers/evaluation-worker/src/index.ts` (`EvaluationDeps.toolSpecs`, `runCase` branches on `source === "simulation"`), `apps/api/src/app.ts` (`evaluation/dataset.run` loads only cases of `run.kind`; pass `toolSpecs` dep from the tool registry), `apps/api/src/improvements.ts` (its runs set `kind: "replay"` explicitly and its "no cases" check counts non-simulation cases)
- Test: `apps/api/src/simulation.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // shared
  export const simulationCaseSchema = z.object({
    name: z.string().trim().min(1).max(100),
    persona: z.string().trim().min(1).max(1000),
    goal: z.string().trim().min(1).max(500),
    expectations: z.string().trim().max(2000).default(""),
    maxTurns: z.number().int().min(1).max(15).default(8),
  });
  export const SIMULATION_LIMITS = { casesPerEmployee: 20, runsPerHour: 10 } as const;
  // worker
  export const END_MARK = "[END]";
  export function callerSystem(c: { persona: string; goal: string }): string;
  /** Validates input against the tool's spec and answers a fake success; never calls the real tool. */
  export function simulatedExecutor(specs: ToolSpec[]): ToolExecutor;
  EvaluationDeps.toolSpecs: (tools: { tool: string; config: unknown }[]) => ToolSpec[];
  ```
- Simulated results: `{ ok: true, simulated: true, ...perTool }` where perTool for `calendar_book_meeting` is `{ start: input.start, status: "booked" }`, `send_*`/email: `{ status: "sent" }`, lookups: `{ found: true, note: "simulated record" }`, any other: `{ status: "done" }`. Invalid input (missing required fields per `inputSchema.required`, wrong primitive types) returns `{ executionId, status: "FAILED", result: { error: "Invalid input: <field>" } }`. Outcome status `SUCCEEDED`; executionId `sim_<random>`; no audit row (the conversation's message `tools` field records the call as usual).

- [ ] **Step 1: Write failing tests** `simulation.test.ts` (fake provider scripted per route task: `evaluation` = AI caller and graders, `chat` = employee):
  - `"a simulation runs until the caller writes [END]"`: caller says "Hi, I want to book Friday 3pm" then `"Thanks [END]"`; employee answers twice; conversation on `EVALUATION_CHANNEL` with 2 USER + 2 ASSISTANT messages (the `[END]` text stripped from the last customer message, or not saved if it is only `[END]`); evaluation created with the case's expectations given to graders.
  - `"stops at maxTurns"`: caller never ends, `maxTurns: 3` → exactly 3 customer messages.
  - `"stops when the employee hands off"`: employee calls the transfer path on turn 1 → 1 customer message, no further caller calls.
  - `"granted tools are simulated, never real"`: employee calls `calendar_book_meeting` with valid input → the model got `simulated: true`; `prisma.calendarEvent.count()` unchanged; no email/`ChannelMessage` rows; invalid input → tool result error `Invalid input`.
  - `"an ungranted tool is not offered"`: the fake provider's `tools` list names only granted tools.
  - `"simulation runs play only simulation cases and replay runs only replays"`: dataset with 1 replay + 1 simulation; a `kind: "simulation"` run has `total 1` and its evaluation's case is the simulation; a `replay` run (improvement path) has `total 1` for the replay.
  - `"simulated conversations stay out of the inbox and usage counts"`: inbox list empty; `UsageEvent` with type `conversation` none for it.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test:file src/simulation.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** schema + migration (`pnpm db:generate`, `pnpm db:migrate`), shared schemas, `simulate.ts`, the `runCase` branch: loop `for turn < maxTurns`: caller `provider({...scope, task: "evaluation"}).stream({ system: callerSystem(case), messages: transcript-as-seen-by-caller })` (roles flipped: employee replies are `user`, caller's own lines `assistant`); stop if reply contains `END_MARK` (send the text before it if non-empty); else `runTurn` with `tools: specs.length ? { executor: simulatedExecutor(specs), specs } : undefined`; stop when the turn emits a handoff event. Then grade as replays do.
- [ ] **Step 4: Run** `simulation.test.ts`, `quality.test.ts`, `improvement.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(quality): AI-caller simulations with simulated tools`.

---

### Task 8: Simulations API, card and the Publish warning

**Files:**
- Modify: `apps/api/src/quality.ts` (routes below), `packages/agent-runtime/src/` new `scenarios.ts` (suggest prompt + parser, exported from `index.ts`)
- Create: `apps/dashboard/src/components/employees/employee-simulations.tsx`, `apps/dashboard/src/components/employees/publish-check.tsx`
- Modify: `apps/dashboard/src/app/(app)/employees/[id]/page.tsx` (Simulations card; Publish dialog shows `PublishCheck`)
- Test: `apps/api/src/simulation.test.ts` (more tests), `apps/dashboard/src/components/employees/publish-check.test.ts`

**Interfaces:**
- Produces routes (all under `/workspaces/:workspaceId/employees/:id/simulations`, members read, admins write):
  - `GET ""` → `{ cases: EvalCaseInfo[]; latestRun: EvalRunInfo | null }` (simulation cases of the employee's `regressionSuite`, created on first write).
  - `POST ""` body `simulationCaseSchema` → case (409 past `SIMULATION_LIMITS.casesPerEmployee`).
  - `PUT "/:caseId"`, `DELETE "/:caseId"`.
  - `POST "/suggest"` → `{ suggestions: SimulationCaseInput[] }` (3-5, writes nothing; model task `evaluation`; 502 on unparsable answer).
  - `POST "/runs"` body `{ version?: number }` (default: latest version) → `EvalRunInfo` with `kind: "simulation"`; 400 with no simulation cases; 409 while one is PENDING/RUNNING for this employee; 429 after 10 in the past hour in the workspace.
  - `GET "/check?version=<n>"` → `PublishCheck = { status: "passed" | "failed" | "not_run" | "running" | "no_simulations"; run: EvalRunInfo | null; failed: { caseId: string; name: string; conversationId: string; finding: string | null }[] }` for the newest simulation run of that version.
- Consumes: `simulationCaseSchema`, `SIMULATION_LIMITS`, `EvalRun.kind` (Task 7).
- Produces (dashboard): `PublishCheck` component props `{ workspaceId: string; employeeId: string; version: number; onAskAvo: (failure: PublishCheck["failed"][number]) => void }`; `askAvoAbout` hook from Task 9 is wired later — until then `onAskAvo` is optional.

- [ ] **Step 1: Write failing API tests** `simulation.test.ts`: CRUD with role checks (member 403 on POST) and isolation (other org 404); 21st case 409; suggest returns 3-5 valid cases from a scripted model and saves nothing; run while one is RUNNING → 409; 11th run in an hour → 429; `check` returns `not_run` before a run, `failed` with the failing case and finding after a scripted failing grade, `passed` after a passing one, `no_simulations` with no cases, and only considers runs of the requested version.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** routes and `scenarios.ts` (prompt: propose 3-5 scenarios from the config — happy path, an upset customer, off-topic, asks for a person, Hindi/Hinglish when the employee's language includes it — JSON array; parse with `simulationCaseSchema`, drop invalid).
- [ ] **Step 4: Run** `simulation.test.ts` — Expected: PASS.
- [ ] **Step 5: Write failing dashboard test** `publish-check.test.ts` for pure `publishCheckMessage(check: PublishCheck): { tone: "ok" | "warn"; text: string }`: passed → ok "All N simulations passed"; failed → warn "2 of 5 simulations failed"; not_run → warn "Simulations have not run on version N"; running → warn "Simulations are still running"; no_simulations → ok-tone hint "Add simulations to test before publishing".
- [ ] **Step 6: Implement** `EmployeeSimulations` (Card with Item list: name, persona, goal, last result Badge; "Add" Dialog form; "Suggest scenarios" showing suggestions with per-item Add; "Run simulations" AlertDialog with estimate `cases × maxTurns × 2` model calls; results with links to the evaluation conversation; each failed row has an "Ask Avo to fix" Button calling `onAskAvo` when provided) and `PublishCheck` (Alert from `publishCheckMessage`; Publish button never disabled by it).
- [ ] **Step 7: Run** dashboard tests, `pnpm typecheck`, `pnpm lint` — Expected: PASS.
- [ ] **Step 8: Commit** `feat(employees): simulations card and a warning on publish`.

---

### Task 9: Ask Avo in the editor

**Files:**
- Modify: `packages/shared/src/ai.ts` (`assistantRequestSchema.employee`, `AssistantReply.proposal`, `AVO_EDITABLE_FIELDS`)
- Modify: `apps/api/src/assistant.ts` (editor context, recent failures, `propose_changes` tool)
- Modify: `apps/dashboard/src/components/assistant.tsx` (accept an editor context, suggestion chips, proposal diff with Apply/Dismiss; expose `openAvo({ question?, employee? })` through the existing Avo context/provider)
- Modify: `apps/dashboard/src/app/(app)/employees/[id]/edit/page.tsx` and `components/employees/employee-form.tsx` (header "Ask Avo to improve" Button with `Sparkles`; failures Alert with "Ask Avo to fix"; Apply writes the proposed values into the form state)
- Modify: `apps/dashboard/src/components/employees/employee-simulations.tsx`, `publish-check.tsx` (wire `onAskAvo` to `openAvo` with the failure's transcript link and finding)
- Test: `apps/api/src/assistant.test.ts` (create if absent), `apps/dashboard/src/components/assistant-chips.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const AVO_EDITABLE_FIELDS = ["description", "personality", "systemInstructions", "goals", "calls.welcomeMessage"] as const;
  // assistantRequestSchema gains:
  employee: z.object({
    id: z.string().min(1),
    draft: employeeConfigSchema.partial(), // the form as it is now
    focus: z.object({ caseId: z.string(), conversationId: z.string() }).optional(), // "Ask Avo to fix" on a failed simulation
  }).optional()
  export type AvoProposal = { changes: { field: (typeof AVO_EDITABLE_FIELDS)[number]; value: string | string[] }[]; reason: string };
  export type AssistantReply = { reply: string; navigate: string | null; proposal: AvoProposal | null };
  ```
  (Builder: if the greeting field has a different path than `calls.welcomeMessage`, use the real path from `callSettingsSchema`.)
- Server: with `employee`, load the employee by id within the scope (404 otherwise); add to the system prompt the draft as JSON (capped 12,000 chars), the newest 5 failed `EvaluationResult` findings for that employee with quoted evidence, and the focused conversation's last 20 messages when `focus` is set (same scope check); offer `propose_changes` (input schema: `changes[]`, `reason`); validate each change: field in `AVO_EDITABLE_FIELDS`, the draft with the change applied passes `employeeConfigSchema.partial()`; invalid proposals are answered back to the model as a tool error once, then dropped.
- Dashboard pure helper: `avoChips(ctx: { hasFailures: boolean; language: string }): string[]` → always "Shorter greeting", "Sound friendlier"; "Fix the latest failures" first when `hasFailures`; "Add Hindi + English" when `language` starts with `en`.

- [ ] **Step 1: Write failing API tests** `assistant.test.ts` (fake provider): `"Avo sees the draft and recent failures"` — system prompt contains a draft instruction string and a failure quote; `"a valid proposal is returned"` — model calls `propose_changes` for `systemInstructions` → reply has `proposal.changes[0].field === "systemInstructions"`; `"a disallowed field is refused"` — `field: "escalation"` → `proposal === null`; `"another organization's employee is 404"`; `"without employee context there is no propose_changes tool"`.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test:file src/assistant.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** schema, server context, tool, validation.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Write failing dashboard test** `assistant-chips.test.ts` for `avoChips` (the 3 cases above).
- [ ] **Step 6: Implement** the dashboard: Avo window accepts the editor context; empty state line "I can change this employee's draft. Try:" with chips (AI Elements `Suggestion` if present in `components/ai-elements/`, else add it with `pnpm dlx shadcn@latest add https://registry.ai-sdk.dev/suggestion.json` in `apps/dashboard`); a proposal renders with `ConfigDiff` (`components/improvements/config-diff.tsx`) for the changed fields, Apply fills the form (does not save) and Dismiss closes it; editor header button; failures Alert (count, evaluator name, one quoted finding) from the existing failures API filtered to the employee; simulations/publish "Ask Avo to fix" open Avo with `focus` and the question "Fix this failed simulation: <name>".
- [ ] **Step 7: Run** dashboard tests, `pnpm typecheck`, `pnpm lint` — Expected: PASS.
- [ ] **Step 8: Commit** `feat(avo): ask Avo to improve an employee from the editor`.

---

### Task 10: Code view, docs and the final check

**Files:**
- Create: `apps/dashboard/src/lib/employee-snippets.ts`, `apps/dashboard/src/components/employees/employee-code.tsx`
- Modify: `apps/dashboard/src/app/(app)/employees/[id]/page.tsx` (Code card)
- Modify: `docs/STATUS.md` (G1 row, header line), `docs/DECISIONS.md` (Sidekick rename UI-only; simulations warn only and separate run kinds; templates in code; tags unversioned; variables stored per conversation), `docs/ARCHITECTURE.md` (new routes and columns)
- Test: `apps/dashboard/src/lib/employee-snippets.test.ts`

**Interfaces:**
- Produces: `employeeSnippets(input: { employeeId: string; apiBase: string; hasPhone: boolean; variables: string[] }): { curl: string; typescript: string; python: string }` — send a message (with `variables` filled with the employee's placeholders as `"..."` values when any), stream a reply, and when `hasPhone` place a call and bridge a call; key shown as `wfk_...`.

- [ ] **Step 1: Write failing test** `employee-snippets.test.ts`: the employee id appears in all three; curl targets `${apiBase}/v1/employees/<id>/messages`; with `variables: ["plan"]` all three include `plan`; without a phone no call snippet; every SDK method used in the TypeScript snippet (`employees.sendMessage`, `employees.stream`, `calls.create`/`calls.bridge` — use the real names) exists in `packages/sdk/src/index.ts` (read the file and check `methodName(` occurs), and likewise the Python names in `packages/sdk-python/workforce_sdk/__init__.py`.
- [ ] **Step 2: Run** `pnpm --filter @workforce/dashboard test` — Expected: FAIL.
- [ ] **Step 3: Implement** `employeeSnippets` and `EmployeeCode` (Card with Tabs curl / TypeScript / Python, copy button as used by the web-chat embed `CopyBlock`, link to Settings > API Keys).
- [ ] **Step 4: Run** dashboard tests — Expected: PASS.
- [ ] **Step 5: Update docs** (STATUS row "Agent builder (G1)" with what was built, tests run, migrations `20261217090001`-`20261217090003` needing `prisma migrate deploy`, and what is untested live: real-model simulations, scenario suggestions, Avo proposals, XLSX/PPTX from real Office files, browser checks).
- [ ] **Step 6: Final check**: `pnpm typecheck`, `pnpm lint`, the API test files touched in this phase (`employees`, `knowledge-parse`, `knowledge`, `employee-templates`, `variables`, `developer`, `voice`, `bridge`, `conversations`, `marketplace`, `simulation`, `quality`, `improvement`, `assistant`), and dashboard tests — Expected: all PASS (lint may still flag the owner's untracked `seed-dummy.tmp.ts`; leave it).
- [ ] **Step 7: Commit** `feat(employees): code view; docs for Phase G1`.
