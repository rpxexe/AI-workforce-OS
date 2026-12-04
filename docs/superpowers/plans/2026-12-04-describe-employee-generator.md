# Describe-the-Employee Generator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin describes an AI employee in plain words, gets a validated draft (config, tools, knowledge, suggested channels, follow-up questions) that fills the create form, and creates it as a draft.

**Architecture:** A pure generator in `packages/agent-runtime/src/generator.ts` (one LLM call, JSON answer, then server-side validation against what the workspace really has), modelled on `copilot.ts`. A new route file `apps/api/src/generate.ts` loads the catalog, sources and workflows, rate-limits, and calls it. The dashboard adds a "Describe your employee" card above `EmployeeForm` on the create page; Create then saves the employee and applies tools and knowledge through the existing routes.

**Tech Stack:** Fastify, Prisma, zod 4, node:test, Next.js 16 + shadcn/ui.

**Spec:** `docs/superpowers/specs/2026-12-03-agent-tools-and-generator-design.md`, section "Phase 22: describe-the-agent generator" (incl. the "Settled 2026-12-04" note).

## Global Constraints

- Code outside the dashboard runs on Node type stripping: no enums, no parameter properties, relative imports end in `.ts`.
- Every query filters on `organizationId` and `workspaceId` from `inWorkspace(admin(req), workspaceId)`; never from the body.
- The route writes nothing to the database (except the rate-limit counter).
- Model: `ai.provider({ organizationId, workspaceId, task: "default" })`. The router meters usage as for other calls.
- Rate limit: 10 generations per hour per workspace, counter key `employeegen:<workspaceId>`, window `3_600_000` ms, 429 above it.
- URLs, phone numbers and phone-number ids are never invented: anything the model puts there is removed and listed in `missing`.
- Nothing is published. The created employee is a DRAFT (existing create route).
- Dashboard: shadcn/ui from `components/ui/` only (Card, Textarea, Button, Spinner, Alert, Badge, Field), lucide icons, theme tokens. Read `apps/dashboard/AGENTS.md` first.
- Run only the relevant tests (`employee-generator.test.ts`, dashboard tests), not the full suite.

## Review Focus

- Model returns non-JSON or JSON wrapped in prose/code fences: extract the first `{...}`; if none parses, 502 "The generator could not answer", not a 500.
- Model returns a config that fails `employeeConfigSchema` (name 200 chars, unknown language, bad hours): each bad field falls back to the default for that field; the draft still comes back.
- Model names a knowledge source id or workflow id from another workspace: dropped silently (cross-tenant ids must not leak or be echoed).
- Model invents `send_webhook.url` / `capture_lead.webhookUrl` / `http_request.allowedHosts` / `send_sms.phoneNumberId`: removed; tools that become invalid are dropped and named in `missing`.
- 11th generation in an hour in the same workspace: 429; another workspace in the same org is unaffected.

---

### Task 1: Shared contract

**Files:**
- Modify: `packages/shared/src/employee.ts` (append after `setStatusSchema`)

**Interfaces:**
- Produces:
  - `generateEmployeeSchema = z.object({ description: z.string().trim().min(10).max(4000), answers: z.array(z.object({ question: z.string().max(300), answer: z.string().trim().max(1000) })).max(5).default([]), timezone: z.string().max(64).default("UTC") })`
  - `type GenerateEmployee = z.infer<typeof generateEmployeeSchema>`
  - `type GeneratedEmployee = { config: EmployeeConfig; tools: { name: ToolName; config: Record<string, unknown> }[]; knowledgeSourceIds: string[]; channels: ChannelKind[]; missing: string[] }` — `missing` holds at most 3 follow-up questions, phrased as questions.

- [ ] **Step 1:** Add the schema and types above (import `ToolName` from `./tool.ts`, `ChannelKind` from `./channel.ts`; check for an import cycle and use `import type`).
- [ ] **Step 2:** Run `pnpm typecheck`. Expected: passes.
- [ ] **Step 3:** Commit `feat(shared): employee generator contract`.

### Task 2: Generator and validation

**Files:**
- Create: `packages/agent-runtime/src/generator.ts`
- Modify: `packages/agent-runtime/src/index.ts` (export)
- Test: `apps/api/src/employee-generator.test.ts` (unit part; no database needed for these tests)

**Interfaces:**
- Consumes: Task 1 types; `AIProvider`, `AIProviderError` from `@workforce/ai-provider`; `employeeConfigSchema`, `defaultEmployeeConfig`, `toolConfigSchemas`, `TOOL_NAMES`, `CHANNEL_KINDS`, `LANGUAGES` from `@workforce/shared`.
- Produces:
  - `type GeneratorCatalog = { tools: { name: ToolName; title: string; description: string }[]; sources: { id: string; name: string }[]; workflows: { id: string; name: string }[] }`
  - `export async function generateEmployee(input: { provider: AIProvider; request: GenerateEmployee; catalog: GeneratorCatalog; timeoutMs: number }): Promise<GeneratedEmployee>` — throws `AIProviderError` on empty answer, `GeneratorError` (new, exported) when no JSON object parses.
  - `export function validateDraft(raw: unknown, catalog: GeneratorCatalog, timezone: string): GeneratedEmployee` — pure.

Prompt (exact content is the builder's): one JSON object with `name, description, role, personality, systemInstructions, goals, language, workingHours, escalation, tools: [{name, config}], knowledgeSourceIds, channels, missing`. Include: tool catalog (name, title, description, and `z.toJSONSchema(toolConfigSchemas[name])`), sources and workflows (id + name), language codes from `LANGUAGES`, the timezone, the follow-up answers, and the rule "leave URLs, hosts and phone numbers empty and ask for them in `missing`; at most 3 questions". Stream like `copilot.ts` and join text events.

`validateDraft` rules:
- Config: start from `defaultEmployeeConfig(timezone)`; for each key of `employeeConfigSchema.shape`, take the model's value if `shape[key].safeParse` succeeds, else keep the default. Force `avatar` default if invalid; `escalation.transferNumber` and `escalation.contactEmail` always `""`. If the result still fails `employeeConfigSchema` (empty name/role), set `name: "New employee"`, `role: "Assistant"`.
- Tools: keep names in `TOOL_NAMES`, first occurrence only. Before parsing, delete `url`, `webhookUrl`, `allowedHosts`, `phoneNumberId` from the config; filter `run_workflow.workflowIds` to catalog ids. Parse with `toolConfigSchemas[name]`; on failure drop the tool and add a question naming it (e.g. "Which https URL should send_webhook post to?").
- `knowledgeSourceIds`, `channels`: keep only catalog ids / `CHANNEL_KINDS`, deduplicated.
- `missing`: strings only, model's first, then the dropped-tool questions; trimmed, max 3.

- [ ] **Step 1: Write failing tests** in `employee-generator.test.ts`:
  - `validateDraft keeps a valid draft`: input with name "Riya", role "Receptionist", language "hi", tools `[{name:"calendar_book_meeting",config:{reminderMinutes:30}}]`, catalog source `s1` → output config.name "Riya", tools equal input, `knowledgeSourceIds` `["s1"]` when given `["s1"]`.
  - `validateDraft drops what the workspace does not have`: `knowledgeSourceIds: ["s1","other"]`, `tools:[{name:"run_workflow",config:{workflowIds:["w1","other"]}},{name:"made_up",config:{}}]`, `channels:["web_chat","fax"]` → `["s1"]`, one tool `run_workflow` with `["w1"]`, `["web_chat"]`.
  - `validateDraft never keeps invented URLs or numbers`: `send_webhook {url:"https://x.example.com"}`, `send_sms {phoneNumberId:"p1"}`, `escalation.transferNumber "+911234567890"` → both tools dropped, `escalation.transferNumber === ""`, `missing.length >= 1 && missing.length <= 3`.
  - `validateDraft falls back per field`: `name: "x".repeat(200)`, `language: "klingon"`, `goals: ["ok"]` → name "New employee", language "en", goals `["ok"]`.
  - `generateEmployee reads JSON wrapped in prose`: fake provider yielding `` 'Here you go:\n```json\n{"name":"Ava","role":"Support"}\n```' `` → config.name "Ava".
  - `generateEmployee rejects an answer with no JSON`: fake yielding `"sorry"` → rejects with `GeneratorError`.
- [ ] **Step 2:** Run `pnpm --filter @workforce/api exec node --env-file=../../.env --test src/employee-generator.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement `generator.ts` and export `generateEmployee, validateDraft, GeneratorError, type GeneratorCatalog` from `index.ts`.
- [ ] **Step 4:** Rerun. Expected: PASS.
- [ ] **Step 5:** Commit `feat(agent-runtime): employee generator with draft validation`.

### Task 3: API route

**Files:**
- Create: `apps/api/src/generate.ts`
- Modify: `apps/api/src/app.ts` (register after `conversationRoutes(app, authenticate, ai)`)
- Test: `apps/api/src/employee-generator.test.ts` (route part, with the database)

**Interfaces:**
- Consumes: Task 2; `guards`, `httpError` from `./auth.ts`; `within` from `./employees.ts`; `toolRegistry` from `@workforce/tools`; `type Ai` from `./channels/service.ts`.
- Produces: `export function generatorRoutes(app: FastifyInstance, authenticate: Authenticate, ai: Pick<Ai, "provider" | "timeoutMs">, count: (key: string, windowMs: number) => Promise<{ count: number }>)` registering `POST /workspaces/:workspaceId/employees/generate` → `GeneratedEmployee`. Registered as `generatorRoutes(app, authenticate, ai, shared.count)`.

Route: `inWorkspace(admin(req), workspaceId)` → parse body with `generateEmployeeSchema` → count `employeegen:<workspaceId>` over `3_600_000`; `> 10` → 429 "At most 10 generations an hour in this workspace; try again later" → catalog: `toolRegistry.list()` (name, title, description), `prisma.knowledgeSource.findMany({ where: within(scope), select: { id, name }, take: 100 })`, `prisma.workflow.findMany({ where: { ...within(scope), deletedAt: null }, select: { id, name }, take: 100 })` → `ai.provider(... task: "default")` (throw → 503 like `inbox.ts:525`) → `generateEmployee` (throw → 502 "The generator could not answer: …").

- [ ] **Step 1: Write failing tests** (use `buildApp({ authenticate: headerAuth, provider: fake, logger: false })`, fake as in `handoff.test.ts:52`, its answer set per test; orgs via `newOrg`, cleanup `deleteOrgs`):
  - `generate returns a validated draft and writes nothing`: admin POST with description "A receptionist for my dental clinic" → 200, body.config.name from fake; `prisma.aiEmployee.count({ where: { organizationId } })` unchanged.
  - `members cannot generate`: `memberOf(org)` → 403.
  - `ids from another workspace are dropped`: create a knowledge source in org B's workspace, fake returns its id → `knowledgeSourceIds` `[]`.
  - `rate limited per workspace`: 10 POSTs 200, 11th 429; a POST to a second workspace of the same org → 200.
  - `bad model answer is 502`: fake yields "sorry" → 502.
  - `short description is 400`: description "hi" → 400.
- [ ] **Step 2:** Run the test file. Expected: route tests FAIL (404).
- [ ] **Step 3:** Implement `generate.ts` and register it.
- [ ] **Step 4:** Rerun. Expected: all PASS. Run `pnpm typecheck && pnpm lint`.
- [ ] **Step 5:** Commit `feat(api): POST employees/generate`.

### Task 4: Dashboard

**Files:**
- Create: `apps/dashboard/src/components/employees/describe-employee.tsx`
- Modify: `apps/dashboard/src/app/(app)/employees/new/page.tsx`

**Interfaces:**
- Consumes: `GeneratedEmployee`, `ToolInfo` from `@workforce/shared`; `useApi`; existing `PUT .../employees/:id/tools` (`{ tools }`) and `PUT .../employees/:id/knowledge` (`{ sourceIds }`).
- Produces: `export function DescribeEmployee({ workspaceId, onDraft }: { workspaceId: string; onDraft: (draft: GeneratedEmployee) => void })`.

UI: a Card "Describe your employee" with a Textarea (placeholder e.g. "A friendly receptionist for my dental clinic in Pune who books appointments in Hindi and English") and a Generate Button with Spinner while running. After a draft: if `missing` is non-empty, an Alert listing each question with a Textarea for its answer and a "Regenerate" Button that sends `{ description, answers, timezone }`. Below, Badges for the suggested tools (titles from `GET /workspaces/:id/tools`), knowledge sources, and channels with a line "Set up channels on the employee's Channels card after creating it."

Page: hold `draft` in state; `onDraft` sets it and bumps `formKey`, and `initial` becomes `draft.config`. `onSubmit`: POST the employee as today; then if `draft?.tools.length` PUT tools, if `draft?.knowledgeSourceIds.length` PUT knowledge. If either PUT fails, still route to the employee page; the `api` helper's error toast tells the admin what failed.

- [ ] **Step 1:** Implement both files.
- [ ] **Step 2:** Run `pnpm typecheck && pnpm lint` and `pnpm --filter dashboard test`. Expected: pass.
- [ ] **Step 3:** Start `pnpm dev`, open `/employees/new`, generate from a description, answer a question, regenerate, create; check the employee page shows the tools and knowledge. Report honestly if not tried.
- [ ] **Step 4:** Commit `feat(dashboard): describe your employee on the create page`.

### Task 5: Record the phase

**Files:**
- Modify: `docs/STATUS.md` (Phase 22 row, open item for browser and real-model checks), `docs/ARCHITECTURE.md` (route list)

- [ ] **Step 1:** Add the Phase 22 row with test counts and what was not tried (real model, browser).
- [ ] **Step 2:** Commit `docs: phase 22 status`.
