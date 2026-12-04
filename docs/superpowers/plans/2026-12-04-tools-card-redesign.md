# Tools Card Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the employee Tools card from one flat list of 17 AI-facing descriptions into collapsible groups of compact, plain-language rows with settings behind a toggle.

**Architecture:** A pure module `tool-catalog.ts` owns the human copy (label, blurb, group) per `ToolName`, the group order, and the "needs setup" rule; `employee-tools.tsx` renders groups and rows from it with shadcn `Collapsible`, `Item`, `Tooltip`. Save, validation and the API stay exactly as they are.

**Tech Stack:** Next.js 16 (apps/dashboard), React, shadcn/ui, lucide-react, Tailwind theme tokens, `node --test` for pure functions.

**Spec:** docs/superpowers/specs/2026-12-04-tools-card-redesign-design.md

## Global Constraints

- shadcn/ui components from `apps/dashboard/src/components/ui/` only; never raw `<button>`/`<input>`/`<label>`/`<select>`; lucide-react icons; Tailwind + theme tokens, no hard-coded colours (CLAUDE.md).
- No change to the API, tool grants, `toolConfigSchemas`, or the catalog's AI-facing `title`/`description`.
- Groups, in this order: `Calendar`, `Customers & leads`, `Messages`, `Phone calls`, `Automations & integrations`; unknown tools go to `Other` (last).
- Group membership: Calendar = `calendar_book_meeting`, `calendar_availability`, `calendar_reschedule`, `calendar_cancel`; Customers & leads = `lookup_customer`, `update_customer`, `create_note`, `create_task`, `capture_lead`; Messages = `send_email`, `send_sms`, `send_whatsapp`; Phone calls = `schedule_callback`, `end_call`; Automations & integrations = `run_workflow`, `http_request`, `send_webhook`. (Use the real `ToolName` strings from `packages/shared/src/tool.ts`; if a name differs, the shared one wins.)
- Labels and blurbs: plain language, blurb under 70 characters, no ids, no permission codes.
- Owner preference: run only dashboard tests for dashboard work.

## Review Focus

1. A tool switched on that needs setup (e.g. SMS with no phone number) must show its settings, not hide them. → Task 1 `needsSetup` test; Task 2 auto-open.
2. Save with a validation error inside a closed group must open that group and that tool's settings so the error is visible. → Task 2.
3. A catalog tool missing from the copy map (future tool) must still render (catalog `title`, group `Other`). → Task 1 test.
4. Read-only users (`canEdit` false) can still expand groups and settings but cannot change anything. → Task 2.
5. The "N of M on" count reflects the unsaved draft, not only what is stored. → Task 2.

---

### Task 1: Tool copy, groups and the needs-setup rule

**Files:**
- Create: `apps/dashboard/src/components/employees/tool-catalog.ts`
- Test: `apps/dashboard/src/components/employees/tool-catalog.test.ts`

**Interfaces:**
- Consumes: `ToolName`, `ToolInfo`, `toolConfigSchemas` from `@workforce/shared`; `toConfig`, `ToolDraft` from `./tool-config.ts`.
- Produces:
  - `type ToolGroup = "Calendar" | "Customers & leads" | "Messages" | "Phone calls" | "Automations & integrations" | "Other"`
  - `const TOOL_GROUPS: readonly ToolGroup[]` (order above)
  - `toolCopy(tool: ToolInfo): { label: string; blurb: string; group: ToolGroup }` — map lookup; fallback `{ label: tool.title, blurb: "", group: "Other" }`
  - `groupTools(catalog: ToolInfo[]): { group: ToolGroup; tools: ToolInfo[] }[]` — groups in `TOOL_GROUPS` order, empty groups dropped, catalog order kept inside a group
  - `HAS_SETTINGS: ReadonlySet<ToolName>` = `calendar_book_meeting`, `http_request`, `send_webhook`, `run_workflow`, `send_sms`, `schedule_callback`, `capture_lead`
  - `needsSetup(name: ToolName, d: ToolDraft): boolean` — `!toolConfigSchemas[name].safeParse(toConfig(name, d)).success`

- [ ] **Step 1: Write the failing tests** in `tool-catalog.test.ts` (match how `employee-tools.test.ts` imports):
  - `every ToolName has copy`: for each name in the shared `TOOL_NAMES`, `toolCopy({ name, title: "x" } as ToolInfo).group !== "Other"` and blurb length is between 1 and 69.
  - `groupTools orders groups and drops empty ones`: catalog `[send_sms, calendar_cancel, run_workflow]` → groups `["Calendar", "Messages", "Automations & integrations"]`.
  - `unknown tool falls back`: `toolCopy({ name: "future_tool", title: "Future" })` → `{ label: "Future", group: "Other" }`, and `groupTools` puts it last.
  - `needsSetup`: `send_sms` with an empty draft (from `fromConfig("send_sms", {})`) → `true`; `lookup_customer` empty draft → `false`.
- [ ] **Step 2: Run, expect FAIL** — `cd apps/dashboard && node --test src/components/employees/tool-catalog.test.ts` → module not found.
- [ ] **Step 3: Implement `tool-catalog.ts`** with the copy map for all 17 tools (wording is the builder's call within the constraints).
- [ ] **Step 4: Run, expect PASS** — same command, plus `node --test src/components/employees/employee-tools.test.ts` still passes.
- [ ] **Step 5: Commit** — `git add` the two files; `feat(dashboard): plain-language tool copy and groups`.

### Task 2: Grouped Tools card

**Files:**
- Modify: `apps/dashboard/src/components/employees/employee-tools.tsx` (the `ToolsForm` list at ~98-195)
- Modify only if the inline settings move: `apps/dashboard/src/components/employees/tool-settings.tsx` (move the `http_request` hosts, `calendar_book_meeting` reminder and `send_webhook` URL blocks into `ToolSettings` so every tool's settings render in one place)

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces: no new exports.

- [ ] **Step 1: Header** — above the groups, show `"{on} of {catalog.length} on"` computed from `draft` (unsaved changes count). Keep Save button and the footer note where they are.
- [ ] **Step 2: Groups** — render `groupTools(catalog)`; each group is a shadcn `Collapsible` with a trigger showing group name, `"{n} on"` (draft), and a chevron (lucide). Open state per group: initially open if any tool in it is on in `initial`; after `save()` finds errors, open every group that contains an errored tool.
- [ ] **Step 3: Rows** — each tool is a shadcn `Item` (size/variant per `components/ui/item.tsx`): lucide icon (builder picks per tool), `toolCopy(tool).label`, blurb, an info icon with `Tooltip` listing `tool.permissions`, and the existing `Switch` (keep `id`/`Label` association for accessibility). When `d.on && HAS_SETTINGS.has(tool.name)`, show a ghost `Button` "Settings" (`aria-expanded`) that toggles a `Collapsible` panel under the row containing the settings.
- [ ] **Step 4: Auto-open** — open a tool's settings panel when: it is switched on in this session and `needsSetup(name, draft[name])`; or `save()` reports an error for it. Show the existing per-tool error text under the row.
- [ ] **Step 5: Read-only** — with `canEdit` false, groups and settings still expand; inputs, switches and Save stay disabled as today.
- [ ] **Step 6: Verify** — `cd apps/dashboard && node --test src/components/employees/tool-catalog.test.ts src/components/employees/employee-tools.test.ts` pass; `pnpm --filter @workforce/dashboard typecheck` and `pnpm --filter @workforce/dashboard lint` clean (the 1 existing warning in `ui/combobox.tsx` is not yours). Grep the diff for `<button`, `<input`, `<label`, `#[0-9a-f]{3,6}` → none.
- [ ] **Step 7: Commit** — explicit paths only; `feat(dashboard): grouped, plain-language Tools card`.
