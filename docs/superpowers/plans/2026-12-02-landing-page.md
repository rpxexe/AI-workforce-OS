# Landing Page and Status Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public marketing home at `/` (Book a demo, Sign up), GSAP and Lenis motion, and a footer status badge that links to a
real status page at `/status`. The status page is fed by per-minute service checks and by incidents that admins post from `/platform`.

**Architecture:** The landing page is a `(marketing)` route group inside `apps/dashboard`, and the dashboard home moves to
`/dashboard`. Status rules are pure functions in `packages/shared/src/status.ts`. The API runs the checks from an Inngest
schedule, or from an in-process timer when there is no Inngest, and serves public `GET /status` and `GET /status/summary`.
Incident admin routes sit under the existing `/platform` auth.

**Tech Stack:** Next.js 16, shadcn/ui, Tailwind, lucide-react, gsap + @gsap/react, lenis, Clerk, Fastify, Prisma 7,
Inngest, and node:test.

**Spec:** `docs/superpowers/specs/2026-12-02-landing-page-design.md`. Read it before any phase. It holds the section list,
the rules and the anti-goals.

## How to use this plan

Each phase is one session. Paste its prompt, let it finish, check it, then paste the next one. The phases run in order:
20.2 needs 20.1's routes, and 20.4 needs 20.3's API.

```
Phase 20.1: Build Phase 20.1 (Tasks 1-2) of docs/superpowers/plans/2026-12-02-landing-page.md. Read the spec it names first.
Phase 20.2: Build Phase 20.2 (Tasks 3-5) of docs/superpowers/plans/2026-12-02-landing-page.md. Read the spec it names first.
Phase 20.3: Build Phase 20.3 (Tasks 6-8) of docs/superpowers/plans/2026-12-02-landing-page.md. Read the spec it names first.
Phase 20.4: Build Phase 20.4 (Tasks 9-11) of docs/superpowers/plans/2026-12-02-landing-page.md. Read the spec it names first.
Phase 20.5: Build Phase 20.5 (Tasks 12-13) of docs/superpowers/plans/2026-12-02-landing-page.md. Read the spec it names first.
```

## Global Constraints

- Follow `CLAUDE.md`. In particular: shadcn/ui only (check `apps/dashboard/src/components/ui/` first), lucide-react icons,
  theme tokens only, and no raw `<button>`, `<input>`, `<select>`, `<label>` or `<table>`.
- Read `apps/dashboard/AGENTS.md` before writing Next.js code. `cacheComponents` is on, so caching uses
  `"use cache"` + `cacheLife`, never `export const revalidate`.
- `gsap`, `@gsap/react` and `lenis` are imported only from files under `app/(marketing)/` or `components/marketing/`.
- API and shared code: no enums, no parameter properties, and relative imports end in `.ts`. String unions only.
- Status tables have no `organizationId`. Public status output contains no error text, hostnames, keys or organization data.
- After `schema.prisma` changes, run `pnpm db:migrate` then `pnpm db:generate`. Tests run against the local Docker Postgres only.
- No invented proof: no customer logos, testimonials, user counts or uptime numbers that were not measured.
- Respect `prefers-reduced-motion`: no Lenis, and animations jump to their end state. Every anchored section (`id=...`) carries `scroll-mt-20` so native jumps clear the sticky header.
- Branch from `main` as `feat/landing-page`. Commit after each task. End each phase with `pnpm typecheck`, `pnpm lint` and
  `pnpm test` passing.

## Review Focus

1. **A signed-in user opening `/` or an old bookmark of the dashboard home** should land on `/dashboard`, not the
   marketing page. Covered by the Task 1 redirect check and Task 2 link grep.
2. **The status page after a fresh deploy (no checks yet), or a component never configured** must show "no data" or
   leave the component out, never "operational". Covered by the Task 6 `componentState` "unknown" test and the Task 7
   "unconfigured is omitted" test.
3. **The API being down when the badge loads** must show "Status unavailable", not a spinner forever or a crash.
   Covered by the Task 10 badge state helper test.
4. **Two API processes running the timer** must not double-count a minute. Covered by the Task 8 claim test.
5. **A provider check that hangs or throws an error carrying a secret** must time out at 5 s, and nothing of the
   error may reach the public output. Covered by the Task 7 timeout and redaction tests.

---

## Phase 20.1: Routing and marketing shell

### Task 1: Move the dashboard home to `/dashboard` and open `/` and `/status`

**Files:**
- Move: `apps/dashboard/src/app/(app)/page.tsx` to `apps/dashboard/src/app/(app)/dashboard/page.tsx`
- Create: `apps/dashboard/src/lib/public-paths.ts`, `apps/dashboard/src/lib/public-paths.test.ts`
- Modify: `apps/dashboard/src/proxy.ts`, `apps/dashboard/src/components/app-shell.tsx` (lines 74, 105, 153, 204, 259, 266),
  `apps/dashboard/src/app/not-found.tsx:12`, `.env.example`

**Interfaces:**
- Produces: `isPublicPath(pathname: string): boolean` in `lib/public-paths.ts`. It is true for exactly `/`, for `/status`,
  and for `/sign-in`, `/sign-up`, `/platform` and `/api/platform`, each with its sub-paths.

- [ ] **Step 1: Write the failing test** `public-paths.test.ts`. Assert true for `/`, `/status`, `/sign-in/factor-one` and
  `/platform/login`. Assert false for `/dashboard`, `/employees`, `/statusx` and `/sign-inx`.
- [ ] **Step 2: Run** `pnpm --filter @workforce/dashboard test`. Expected: FAIL, the module is not found.
- [ ] **Step 3: Implement `isPublicPath`.** Move `PUBLIC_PATHS` out of `proxy.ts` and use it there. `/` matches exactly,
  never as a prefix.
- [ ] **Step 4: Run the test.** Expected: PASS.
- [ ] **Step 5: Move the page and update every `/`-as-home link** to `/dashboard`: the nav item, the `isActive` special
  case (now `href === "/dashboard"`), both logo links, the `OrganizationList` URLs, the `"/": "d"` shortcut key and
  not-found. Grep `apps/dashboard/src` for `"/"` and `'/'` to catch the rest.
- [ ] **Step 6: Clerk redirects.** Add `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/dashboard` and
  `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/dashboard` to `.env.example`, and tell the owner to set them in `.env`
  and on Vercel.
- [ ] **Step 7: Verify.** Run `pnpm typecheck && pnpm lint`. Expected: pass.
- [ ] **Step 8: Commit** with the message `feat(dashboard): move home to /dashboard, make / and /status public`.

### Task 2: Marketing layout, smooth scroll, header and footer shell

**Files:**
- Create: `apps/dashboard/src/app/(marketing)/layout.tsx`, `apps/dashboard/src/app/(marketing)/page.tsx` (placeholder hero),
  `apps/dashboard/src/components/marketing/smooth-scroll.tsx`, `.../marketing/site-header.tsx`,
  `.../marketing/site-footer.tsx`, `.../marketing/demo-button.tsx`
- Modify: `apps/dashboard/package.json` (deps), `.env.example`

**Interfaces:**
- Produces:
  - `<SmoothScroll>` is a client component that wraps the children.
  - `<DemoButton variant? size?>` opens a Dialog with an iframe of `NEXT_PUBLIC_DEMO_BOOKING_URL`. If that is unset, it
    renders `<Button asChild><a href="mailto:${NEXT_PUBLIC_CONTACT_EMAIL}">`.
  - `<SiteFooter>` has a `statusSlot` area that Task 10 fills.

- [ ] **Step 1: Add the dependencies.** From the repo root, run `pnpm add gsap @gsap/react lenis --filter @workforce/dashboard`.
- [ ] **Step 2: Write `page.tsx`.** It awaits `auth()` from `@clerk/nextjs/server`. With a `userId`, it calls
  `redirect("/dashboard")`. Otherwise it renders the hero placeholder.
- [ ] **Step 3: Write `SmoothScroll`.** Register `ScrollTrigger`. Inside `gsap.matchMedia()` with
  `(prefers-reduced-motion: no-preference)`, create Lenis, call `lenis.on("scroll", ScrollTrigger.update)`, drive it
  from `gsap.ticker.add(t => lenis.raf(t * 1000))` with `gsap.ticker.lagSmoothing(0)`, and destroy it on cleanup.
  Anchor clicks call `lenis.scrollTo(hash)`.
- [ ] **Step 4: Write the header.** It is sticky with a backdrop blur. It shows the Logo, the anchors `#product`,
  `#channels`, `#developers` and `#pricing`, "Sign in" (`/sign-in`), `<DemoButton variant="outline">` and "Sign up"
  (`/sign-up`). Below `md`, the links go in a Sheet.
- [ ] **Step 5: Write the footer** with link columns, the copyright and the empty status slot. Add
  `NEXT_PUBLIC_DEMO_BOOKING_URL`, `NEXT_PUBLIC_CONTACT_EMAIL` and `NEXT_PUBLIC_SITE_URL` to `.env.example`.
- [ ] **Step 6: Verify by hand.** Run `pnpm dev`. Signed out, `/` shows the shell. Signed in, `/` goes to `/dashboard`.
  `/employees` signed out goes to sign-in. Run `next build` and confirm that no route under `(app)` pulls `gsap`: check
  the build output, or grep `.next` chunks that only `(app)` routes load.
- [ ] **Step 7: Commit** with the message `feat(dashboard): marketing layout with Lenis, header, footer, demo button`.

---

## Phase 20.2: Landing sections and motion

### Task 3: Hero, channels and feature grid

**Files:**
- Create: `components/marketing/hero.tsx`, `channels.tsx`, `features.tsx` (all under `apps/dashboard/src/components/marketing/`)
- Modify: `app/(marketing)/page.tsx`

- [ ] **Step 1: Hero.** A one-line headline about AI employees, a subline, `<DemoButton>` and a Sign up Button. The visual
  is a stylised conversation passing through Phone, MessageCircle, MessagesSquare and Mail lucide icons in Cards, on a
  faint grid background (CSS background with theme tokens). All text is in the server HTML.
- [ ] **Step 2: Channels section** (`id="channels"`). Voice, WhatsApp, web chat and email: one employee, one shared
  memory. On desktop it is pinned and scrubbed with ScrollTrigger through the four channels. On mobile and with reduced
  motion, it is a static stack.
- [ ] **Step 3: Feature grid** (`id="product"`). Bento Cards: versioned employees and publishing, knowledge with sources,
  customer memory, tools, human handoff with Copilot, quality checks and improvements, the journey builder, and the
  marketplace. No numbers.
- [ ] **Step 4: Motion.** In each section's `useGSAP` inside `gsap.matchMedia()`, the hero staggers in and sections
  fade and rise on enter. With reduced motion, call `gsap.set` to the end state.
- [ ] **Step 5: Verify at 360 px and 1440 px.** There is no horizontal scroll, no layout shift when animations start,
  and the page is fully usable by keyboard.
- [ ] **Step 6: Commit** with the message `feat(marketing): hero, channels, feature grid with GSAP`.

### Task 4: Developers and pricing

**Files:**
- Create: `components/marketing/developers.tsx`, `pricing.tsx`, `lib/plan-cards.ts`, `lib/plan-cards.test.ts`

**Interfaces:**
- Consumes: `PLANS` and `PLAN_IDS` from `@workforce/shared` (`packages/shared/src/billing.ts`).
- Produces: `planCards(): { id: PlanId; name: string; priceLabel: string; limits: string[]; cta: "signup" | "demo-and-signup" }[]`,
  in `PLAN_IDS` order.

- [ ] **Step 1: Write the failing test.** `planCards()` returns 4 items in `PLAN_IDS` order. The `free` price label is
  `"$0"`. Every other label is `` `$${monthlyUsd}/mo` ``. Only the last plan has `cta === "demo-and-signup"`. Each
  `limits` array is non-empty.
- [ ] **Step 2: Run** `pnpm --filter @workforce/dashboard test`. Expected: FAIL.
- [ ] **Step 3: Implement `planCards`.** Turn each `PlanLimits` field into a readable line.
- [ ] **Step 4: Run the test.** Expected: PASS.
- [ ] **Step 5: Pricing section** (`id="pricing"`). Cards come from `planCards()`. Under them, the exact line
  `Plus usage: AI, voice minutes, messages`. The cards stagger in.
- [ ] **Step 6: Developers section** (`id="developers"`). A Card with monospace code using the real `createClient` and
  `streamMessage` from `packages/sdk`, plus `verifyWebhook`. Open `packages/sdk/src` for the exact signatures. There is
  no install line. Link to `${API_URL}/v1/openapi.json`.
- [ ] **Step 7: Commit** with the message `feat(marketing): developers and pricing sections`.

### Task 5: Final CTA band and the full page pass

**Files:**
- Create: `components/marketing/final-cta.tsx`
- Modify: `app/(marketing)/page.tsx`

- [ ] **Step 1: Final CTA** with both buttons.
- [ ] **Step 2: Full page pass.** All header anchors scroll smoothly to their section. With reduced motion turned on in
  the OS or DevTools, everything shows at once and native scroll works.
- [ ] **Step 3: Verify.** Run `pnpm typecheck && pnpm lint && pnpm --filter @workforce/dashboard build`. Expected: pass.
- [ ] **Step 4: Commit** with the message `feat(marketing): final CTA, page complete`.

---

## Phase 20.2b: Visual direction v2 (restyle)

Spec: "Visual direction v2". Restyles the 20.2 components; the copy, `planCards` and `DemoButton` stay.

### Task 5b: Header, hero, channels, sections, footer

**Files:**
- Modify: `components/marketing/site-header.tsx`, `hero.tsx`, `channels.tsx`, `features.tsx`, `developers.tsx`,
  `pricing.tsx`, `final-cta.tsx`, `site-footer.tsx`
- Create: `components/marketing/waveform.tsx`, `app-frame.tsx`, `in-turn.tsx`, `channel-steps.tsx`, `section-label.tsx`, `header-shell.tsx`, `nav-menus.tsx` (cal.com-style dropdown panels)
- Delete: `components/marketing/channels-pin.tsx`, `hero-cycle.tsx`

**Interfaces:**
- `SectionLabel({ n: number, children })` renders `0{n} — {children}` in mono.
- `Waveform({ className? })`: a row of bars in `bg-foreground` (monochrome), animated with GSAP. Static with reduced motion.
- `ChannelSteps()`: controlled Tabs (vertical), auto-advance every 6000 ms with Progress. A click resets the timer.
  With reduced motion, no auto-advance.

- [ ] **Step 1: Build the components** per the spec section. All markup comes from shadcn (Tabs, Card, Progress,
  NavigationMenu, Button, Badge) and colour only from tokens.
- [ ] **Step 2: Verify.** Run `pnpm typecheck && pnpm lint && pnpm --filter @workforce/dashboard build`, then take
  screenshots at 1440 px and at 360 px (in an iframe; headless Edge has a minimum window width), with and without reduced motion.
- [ ] **Step 3: Commit** with the message `feat(marketing): visual direction v2`.

---

## Phase 20.3: Status backend

### Task 6: Shared status rules

**Files:**
- Create: `packages/shared/src/status.ts`, `packages/shared/src/status.test.ts` (or put the test in `apps/api/src/status.test.ts`
  if shared has no test runner)
- Modify: `packages/shared/src/index.ts` (export)

**Interfaces:**
- Produces:
  - `STATUS_COMPONENTS: readonly { id: ComponentId; name: string; group: "Platform" | "Channels" | "AI" }[]`, the 9 rows
    from the spec's table, with the names copied verbatim.
  - `type ComponentId = "api" | "database" | "redis" | "jobs" | "ai" | "voice" | "whatsapp" | "webchat" | "email"`
  - `type ComponentState = "operational" | "degraded" | "partial_outage" | "major_outage" | "maintenance" | "unknown"`
  - `type IncidentImpact = "degraded" | "partial_outage" | "major_outage" | "maintenance"`
  - `type IncidentStatus = "investigating" | "identified" | "monitoring" | "resolved"`
  - `componentState(lastChecks: { ok: boolean; checkedAt: Date }[], openImpact: IncidentImpact | null, now: Date): ComponentState`
  - `overallState(states: ComponentState[]): ComponentState`
  - `dayLevel(day: { checks: number; failures: number } | null, majorIncident: boolean): "none" | "success" | "warning" | "destructive"`
  - `STATE_LABEL: Record<ComponentState, string>`, with exact labels: operational "All systems normal", degraded
    "Degraded performance", partial_outage "Partial outage", major_outage "Major outage", maintenance "Under maintenance",
    unknown "Status unavailable".
  - Types `StatusSummary = { status: ComponentState; updatedAt: string }` and
    `StatusPage = { status; updatedAt; components: { id; name; group; state; uptime90: number | null; days: { day: string; uptime: number | null; level; incidents: string[] }[] }[]; active: Incident[]; past: Incident[] }`,
    where `Incident = { id; title; impact; status; components: ComponentId[]; startedAt; resolvedAt: string | null; updates: { status; body; createdAt }[] }`.

- [ ] **Step 1: Write the failing tests.**
  - `componentState`: an open impact wins over good checks. 3 OK gives operational. 1 failed of 3 gives degraded. 3 failed
    gives major_outage. The newest check older than 5 minutes gives unknown. No checks gives unknown.
  - `overallState`: the worst state wins. `unknown` is ignored unless every state is unknown. `[]` gives unknown.
  - `dayLevel`: null or 0 checks gives "none". 1000/1 (99.9%) gives success. 1000/5 gives warning. 1000/20 gives
    destructive. 1000/0 with a major incident gives destructive.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Severity order: operational < maintenance < degraded < partial_outage < major_outage.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat(shared): status components and rules`.

### Task 7: Status tables and checks

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Create: `apps/api/src/status/checks.ts`, `apps/api/src/status/checks.test.ts`

**Interfaces:**
- Produces:
  - Models `StatusCheck(id, component, ok, latencyMs, checkedAt; @@index([component, checkedAt]))`,
    `StatusDay(component, day @db.Date, checks, failures, latencySum; @@id([component, day]))`,
    `StatusIncident(id, title, impact, status, components String[], startedAt, resolvedAt?)`,
    `StatusIncidentUpdate(id, incidentId, status, body, adminId, createdAt)`, `StatusRun(minute DateTime @id)` and
    `StatusHeartbeat(name String @id, at DateTime)`.
  - `type Probe = { id: ComponentId; run: (signal: AbortSignal) => Promise<void> }`
  - `probesFromEnv(env: NodeJS.ProcessEnv, deps: { prisma; ping: () => Promise<boolean | "off">; fetch?: typeof fetch; apiUrl: string }): Probe[]`.
    It leaves out any component whose provider env is unset.
  - `runChecks(probes: Probe[], now: Date, deps: { prisma; log }): Promise<void>`. It runs the probes in parallel with
    a 5000 ms `AbortSignal.timeout`, inserts `StatusCheck` rows, upserts `StatusDay` (increments), and deletes
    `StatusCheck` rows older than 48 h.

- [ ] **Step 1: Schema.** Add the models, then run `pnpm db:migrate` (name: `status_page`) and `pnpm db:generate`.
- [ ] **Step 2: Write the failing tests** with fake probes:
  - an OK and a throwing probe write 2 rows (`ok` true and false) and one `StatusDay` per component;
  - a probe that never resolves is recorded as failed by about 5 s (use a short timeout option so the test runs fast);
  - a probe throwing `new Error("key sk-secret")` leaves no `sk-secret` in any row;
  - `probesFromEnv({})` leaves out ai, voice, whatsapp and email;
  - rows older than 48 h are pruned.
- [ ] **Step 3: Run** `pnpm --filter @workforce/api test`. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - The probes: database `SELECT 1`; redis `ping()` (`"off"` means leave it out); jobs, where `StatusHeartbeat`
    "workflow-sweep" must be under 3 min old; webchat, a GET of `${apiUrl}/widget.js` returning 200.
  - ai, voice, whatsapp and email each make one cheap authenticated GET to their provider. Each must have no side
    effects and send no message. The builder picks the endpoint.
  - The api component is OK whenever `runChecks` runs.
- [ ] **Step 5: Heartbeat.** Upsert `StatusHeartbeat{name:"workflow-sweep"}` in the `workflow-sweep` schedule (`app.ts:595`)
  and in the in-process runner tick.
- [ ] **Step 6: Run the tests.** Expected: PASS.
- [ ] **Step 7: Commit** with the message `feat(api): status tables and service checks`.

### Task 8: Schedule, public endpoints and incident admin

**Files:**
- Create: `apps/api/src/status/routes.ts`, `apps/api/src/status.test.ts`
- Modify: `apps/api/src/app.ts` (schedule, timer, routes, CORS), `apps/api/src/jobs.ts` (comment list),
  `apps/api/src/platform/routes.ts` (incident routes, or register them from `status/routes.ts` under the platform hook)

**Interfaces:**
- Consumes: Task 6 and Task 7.
- Produces:
  - `claimMinute(prisma, now: Date): Promise<boolean>` inserts a `StatusRun` for the minute and returns false on a
    unique conflict.
  - `GET /status/summary` returns `StatusSummary`. `GET /status` returns `StatusPage`.
  - `POST /platform/status/incidents { title, impact, components, body }` sets status `investigating` and writes a
    first update.
  - `POST /platform/status/incidents/:id/updates { status, body }` sets `resolvedAt` on `resolved`.
  - `PATCH /platform/status/incidents/:id { title?, impact?, components? }`.
  - `GET /platform/status/incidents` lists the newest 50.

- [ ] **Step 1: Write the failing tests.**
  - `claimMinute` called twice for the same minute returns true, then false.
  - `/status/summary` and `/status` give 200 with no auth and carry `Cache-Control: public, max-age=30` and
    `Access-Control-Allow-Origin: *`.
  - After `runChecks` with one failing fake probe, `/status` shows that component as `degraded` and omits unconfigured ones.
  - No body contains "sk-", "Error" or a hostname.
  - The incident routes give 401 or 403 without a platform session. With one, create, update and resolve work, the
    component shows the incident's impact while it is open, and each write adds a `PlatformAuditLog` row with
    `organizationId` null and the actions `status_incident_created`, `status_incident_updated` and `status_incident_edited`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Schedule `{ id: "status-check", cron: "* * * * *" }`. Its handler calls `claimMinute` and then `runChecks`.
  - Without Inngest, a 60 s `setInterval` runs the same handler when `!queued() && !options.authenticate`.
  - Both GET routes use an in-memory 30 s cache.
  - In CORS, `origin: true` for URLs that start with `/status`.
  - Use zod bodies with impact and status from the shared unions.
- [ ] **Step 4: Run** `pnpm test`. Expected: PASS, with all earlier tests still passing.
- [ ] **Step 5: Commit** with the message `feat(api): status schedule, public status endpoints, incident admin`.

---

## Phase 20.4: Status UI

### Task 9: Public `/status` page

**Files:**
- Create: `apps/dashboard/src/app/(marketing)/status/page.tsx`, `components/marketing/status-bars.tsx`

**Interfaces:**
- Consumes: `GET ${API_URL}/status` returning `StatusPage`.

- [ ] **Step 1: Write the page.** Fetch inside a `"use cache"` function with `cacheLife({ revalidate: 30 })`.
  - A banner Card shows the overall `STATE_LABEL` with a coloured dot (success, warning or destructive token).
  - Components are grouped by `group`. Each row shows the name, the state Badge, `uptime90` as `99.98% uptime`
    (or "No data"), and 90 bars.
  - Each bar is a span coloured by `level` (`none` uses `muted`), with a Tooltip showing the date, the uptime % or
    "No data", and the incident titles.
  - Then "Active incidents" and "Past incidents" (14 days), with timestamped updates.
  - If the fetch fails, show `ErrorState`.
- [ ] **Step 2: Verify by hand** with the API running. Before any checks, components show "No data" and none say
  operational. After 2 or more minutes with Inngest dev or the timer, today's bar fills. At 360 px, the bars fit
  (show 30 days below `sm`).
- [ ] **Step 3: Commit** with the message `feat(marketing): public status page`.

### Task 10: Footer status badge

**Files:**
- Create: `components/marketing/status-badge.tsx`, `lib/status-badge.ts`, `lib/status-badge.test.ts`
- Modify: `components/marketing/site-footer.tsx`

**Interfaces:**
- Produces: `badgeView(result: StatusSummary | "error" | "loading"): { label: string; tone: "success" | "warning" | "destructive" | "muted" }`.

- [ ] **Step 1: Write the failing test.** "error" gives `{ "Status unavailable", "muted" }`. "loading" gives muted.
  operational gives success "All systems normal". degraded and maintenance give warning. partial_outage and
  major_outage give destructive.
- [ ] **Step 2: Run** `pnpm --filter @workforce/dashboard test`. Expected: FAIL.
- [ ] **Step 3: Implement** `badgeView` and the client badge. It fetches `${NEXT_PUBLIC_API_URL}/status/summary` on mount
  and every 60 s. A fetch failure or non-200 response maps to "error". It is a Badge inside a `Link href="/status"`
  with a dot in the tone colour.
- [ ] **Step 4: Run the test.** Expected: PASS. Then stop the API and confirm the footer says "Status unavailable".
- [ ] **Step 5: Commit** with the message `feat(marketing): footer status badge`.

### Task 11: Platform incidents page

**Files:**
- Create: `apps/dashboard/src/app/(platform)/platform/status/page.tsx` and the components next to it
- Modify: the platform nav (in `(platform)/platform/layout.tsx` or its shell)

- [ ] **Step 1: Build the page** following the existing `/platform/health` page patterns (`PageHeader`, Card, Dialog,
  form components, and the platform API client).
  - It lists incidents with their impact and status Badges.
  - "New incident" opens a Dialog with the title, impact (Select), components (ToggleGroup multiple over
    `STATUS_COMPONENTS`) and the first update.
  - Each incident has "Post update" (status plus body) and "Resolve".
- [ ] **Step 2: Verify by hand.** Create an incident on Voice with major_outage. `/status` shows it under Active
  incidents, and today's Voice bar is red within 30 s. Resolve it and it moves to Past incidents.
- [ ] **Step 3: Commit** with the message `feat(platform): status incidents admin page`.

---

## Phase 20.5: Polish, SEO and docs

### Task 12: SEO and quality pass

**Files:**
- Create: `apps/dashboard/src/app/sitemap.ts`, `apps/dashboard/src/app/robots.ts`, `apps/dashboard/src/app/(marketing)/opengraph-image.tsx`
- Modify: `app/(marketing)/page.tsx`, `app/(marketing)/status/page.tsx` (metadata), `app/layout.tsx` (`metadataBase` from `NEXT_PUBLIC_SITE_URL`)

- [ ] **Step 1: Metadata.** Add a title and description per page.
  - The sitemap lists `/` and `/status`.
  - `robots.ts` allows `/` and `/status` and disallows `/dashboard`, `/platform` and the app routes.
  - The OG image uses Next `ImageResponse` with the logo and headline.
  - Add `proxy.ts` matcher exceptions if `/robots.txt`, `/sitemap.xml` or `/opengraph-image` get caught by Clerk.
    Check them signed out.
- [ ] **Step 2: Lighthouse, mobile, on `next build && next start`.** Target `/`: Performance ≥ 90, Accessibility ≥ 95,
  CLS < 0.1. Fix what fails. Typical fixes are lazy-mounting below-fold animations and giving the hero visual fixed dimensions.
- [ ] **Step 3: Commit** with the message `feat(marketing): SEO, OG image, performance pass`.

### Task 13: Docs

**Files:**
- Modify: `docs/STATUS.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`

- [ ] **Step 1: STATUS.md.** Add a Phase 20 row: what was built, what was verified, and what is still open (real
  Lighthouse run on production, demo booking URL set, apex domain, Clerk redirect env on Vercel, `prisma migrate deploy`
  for `status_page`).
- [ ] **Step 2: ARCHITECTURE.md.** Add the `(marketing)` group, `/dashboard`, the status models, the `status-check`
  schedule and timer, the public and platform routes, and the CORS exception.
- [ ] **Step 3: DECISIONS.md.** The landing page lives in the dashboard app (not `apps/web`). The status page is our
  own, with its known limit: it is down when we are down, and minutes with no checks show "no data". `StatusRun`
  claims each minute.
- [ ] **Step 4: Final check.** Run `pnpm typecheck && pnpm lint && pnpm test`. Expected: all pass.
- [ ] **Step 5: Commit** with the message `docs: Phase 20 landing and status page`.
