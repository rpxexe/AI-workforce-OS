# Landing page and status page: design

Date: 2026-12-02. Phase 20 (after Phase 19, platform administration).

## Intent

Avoxbot needs a public front door. A visitor should understand what an AI employee is, see that it works on
voice, WhatsApp, web chat and email, and then either **book a demo** or **sign up**. The look and motion take
their cue from vercel.com: dark, precise, grid lines, monospace accents, scroll-driven reveals. Smooth scrolling
uses Lenis and animation uses GSAP.

The footer carries a live status badge ("All systems normal"). Clicking it opens a public status page in the style
of vercel-status.com: one row per service with its current state and 90-day uptime bars, plus recent incidents.

The product is still in development and some features have not been tried for real (see `docs/STATUS.md`). The
owner will test them. The page is built now and its copy can be adjusted as features are confirmed.

## Goals

- A public marketing home at `/` with two primary calls to action: Book a demo, Sign up.
- Signed-in users who open `/` go straight to the dashboard, at its new home `/dashboard`.
- A public `/status` page backed by real checks, not hard-coded "operational".
- A footer status badge on every marketing page, linking to `/status`.
- Platform admins post and update incidents from `/platform`.

## Non-goals

- A blog, docs site, changelog, careers page or customer stories.
- A separate marketing app or domain (rejected, see Approaches).
- A CMS. Copy lives in code.
- Email or SMS notifications for status subscribers.
- Scheduled maintenance windows (the `maintenance` state exists, but there is no scheduling UI).
- A/B testing or marketing analytics beyond what Vercel already gives.

## Anti-goals (failure even if it works)

- **Invented proof:** fake customer logos, testimonials, user counts or uptime numbers. Use only real numbers or none.
- **A status page that lies:** showing "operational" when nothing was checked. Missing data is shown as "no data".
- **Making the dashboard worse:** broken links to the old `/` home, lost Clerk redirects, slower dashboard pages
  because GSAP or Lenis landed in the app bundle.
- **Copying Vercel:** using its logo, wording, illustrations or exact layouts. Take only the style.
- **Motion that gets in the way:** animations that block reading, hijack the scroll, or ignore
  `prefers-reduced-motion`.

## Constraints (from the repo)

- Next.js 16 in `apps/dashboard`. Read `apps/dashboard/AGENTS.md` before writing Next code.
- UI is shadcn/ui only, with icons from lucide-react and styling through Tailwind plus the theme tokens in `globals.css`.
  No raw `<button>`, `<input>` or `<table>`, and no other UI library. GSAP and Lenis are animation and scroll libraries,
  not UI libraries. They animate shadcn-built markup.
- `apps/dashboard/src/proxy.ts` protects every route unless it is listed in `PUBLIC_PATHS`.
- API code runs on Node with type stripping: no enums or parameter properties, and relative imports end in `.ts`.
- Status data is platform-level, not tenant data, like `PlatformAdmin`. It has no `organizationId`. Public status endpoints
  must never expose organization names, ids, error messages, hostnames or keys.
- After changing `schema.prisma`, run `pnpm db:generate`. Tests use the local Docker Postgres, never Neon.
- Background jobs use the Inngest schedules in `apps/api/src/jobs.ts`.
- Plans and prices come from `PLANS` in `packages/shared/src/billing.ts`.

## Approaches

**Where the landing page lives. Chosen: inside `apps/dashboard`.**

- **A. Inside `apps/dashboard` (chosen).** A `(marketing)` route group owns `/`, and the dashboard home moves to
  `/dashboard`. It reuses shadcn, the theme, Clerk sign-up and the existing Vercel project, with one deploy. The cost
  is updating every link that points to `/` as home and adding marketing paths to `PUBLIC_PATHS`.
- **B. A new `apps/web` app on its own domain.** It gives separate deploys, but needs a second Vercel project, a
  duplicated theme and shadcn setup, and cross-domain sign-up. Rejected as more setup for no gain now.

**Where status data comes from. Chosen: our own checks and page.**

- **A. Our own (chosen).** An Inngest cron runs checks every minute and stores the results. The page is public at
  `/status`, and incidents are managed in `/platform`. It looks like part of the product. **Known limit:** if the API
  or the whole site is down, there are no checks and the page itself may be unreachable. The badge then says
  "Status unavailable", and the page shows those minutes as "no data", not as uptime.
- **B. A hosted service (OpenStatus or Better Stack).** It survives our own outages, but offers less control.
  Rejected by the owner. It can be added later as an outside watcher without changing this design.

## Decided design

### Routing

- `app/(marketing)/page.tsx` serves `/`. It calls Clerk's `auth()`, and a signed-in user is redirected to `/dashboard`.
- `app/(app)/page.tsx` moves to `app/(app)/dashboard/page.tsx`. Update the AppShell nav item, its `isActive` special
  case, both logo links, the `"/": "d"` keyboard shortcut, `OrganizationList` after-select and after-create URLs,
  `not-found.tsx`'s "Back to the dashboard", and anything else that treats `/` as the dashboard (grep for `"/"`).
- Clerk: after sign-in and after sign-up, go to `/dashboard`. Set this with the Clerk fallback redirect env vars or
  props, and add them to `.env.example`.
- In `proxy.ts`, make `/` (exact match only, not as a prefix) and `/status` public.
- The marketing layout (`app/(marketing)/layout.tsx`) has its own header and footer and no AppShell.

### Landing page sections (in order)

1. **Header**, sticky with a blurred background. It shows the logo, anchor links (Product, Channels, Developers,
   Pricing), "Sign in", "Book a demo" (outline) and "Sign up" (primary). On mobile, the links collapse into a Sheet.
2. **Hero.** A one-line headline about AI employees, a subline, both CTAs, and an animated visual: a stylised
   conversation moving through channel icons (phone, WhatsApp, chat, mail), drawn with shadcn Cards and lucide icons
   on a faint grid background.
3. **Channels.** One employee answers on voice, WhatsApp, web chat and email, with shared memory.
4. **Feature grid** (bento-style Cards): versioned employees and publishing, knowledge and RAG with sources, customer
   memory, tools, human handoff with Copilot, quality checks and improvements, the journey builder, and the marketplace.
5. **Developers.** A code snippet that uses the real SDK (`createClient`, `streamMessage`) and a webhook example,
   shown in a Card with a monospace font. *(Builder's call)* There is no install command: `@workforce/sdk` is private
   and not on npm. The snippet links to `/v1/openapi.json` instead.
6. **Pricing.** Cards generated from `PLANS`, so prices never drift from billing. Each shows its monthly price and
   limits, with a "Sign up" CTA and a "Book a demo" link on the top plan. Under the cards, one line says that usage is
   billed on top: "Plus usage: AI, voice minutes, messages" (the owner's decision, so the price isn't understated).
7. **Final CTA band** with both buttons.
8. **Footer.** Link columns, the copyright, and the **status badge**.

Copy is plain and specific to what the product does. Features not yet confirmed for real stay in the copy (the owner
is testing them), but the copy has no numbers or claims that need proof.

### Calls to action

- **Sign up** goes to `/sign-up` (Clerk).
- **Book a demo** opens a shadcn Dialog with an iframe of `NEXT_PUBLIC_DEMO_BOOKING_URL` (for example a Cal.com
  booking link). This needs no new dependency. If the variable is unset, the button becomes a `mailto:` link to
  `NEXT_PUBLIC_CONTACT_EMAIL`. Both variables go in `.env.example`.

### Visual direction v2 (owner, 2026-12-02)

The owner asked for the feel of cal.com, made our own. This replaces the Vercel grid look; the sections, copy rules and
anti-goals above still hold. No logo strip and no customer stories until real ones exist.

- **Surfaces:** no grid lines. Soft near-black background, large radii (`rounded-2xl`), thin borders, generous spacing.
- **No accent colour (owner, 2026-12-02):** monochrome only: foreground, muted and border tokens. Status colours
  (`success`/`warning`/`destructive`) appear only where they carry status meaning (badge, status page).
- **Type (owner, 2026-12-02, replaces the monospace theme):** the dashboard's Geist for everything; Geist Mono only for code and data (code windows, the mock address bar).
- **Header (owner's cal.com reference):** a bordered, rounded (`rounded-2xl`) bar, sticky with a small top gap,
  gaining a shadow once the page scrolls. Left: logo with a small monochrome waveform. Then dropdown triggers with
  chevrons (Product, Features, Developers) and a Pricing link; the open trigger is highlighted. Right: Sign in,
  Book a demo, Sign up (light button). Each dropdown is a large rounded panel: Product has a preview tile per channel
  (a small mock of that channel's conversation, title, one line), Features lists the feature areas with icons,
  Developers has tiles for the API and SDK, webhooks and the OpenAPI document. A footer strip in the panel reads
  "Beta · Avoxbot is in early access" with "Get started →". Our own mocks, never photos or cal.com's content.
- **Hero:** centred headline with inline chips between the words, one of them an animated voice waveform (the
  signature element: Avoxbot is voice-first). Centred CTAs. Below, a large app-window frame (window dots, address
  `app.avoxbot…/conversations`) holding a mock inbox: conversations from each channel on the left, a thread on the
  right whose messages appear in turn. A soft accent glow sits behind the frame.
- **No eyebrows or section numbers** above headings (impeccable craft floor); headings carry the section.
- **Channels:** vertical step cards (one per channel, Tabs for keyboard access) that auto-advance every 6 s with a
  Progress bar on the selected card; clicking a card selects it and pauses for that cycle. The mock card for the
  selected channel shows on the right (on phones, under the cards). Replaces the scroll-pinned section.
- **Developers:** pill tabs above a large framed code window.
- **Footer:** the Avoxbot wordmark very large and faint across the bottom.
- With reduced motion: no waveform motion, no auto-advance, messages all shown.

### Motion (GSAP + Lenis)

- Add `gsap` (with `@gsap/react` for `useGSAP`) and `lenis` to `apps/dashboard`. Import them only from
  `(marketing)` components, so they never reach the dashboard bundle.
- One client `SmoothScroll` provider in the marketing layout. It starts Lenis, drives it from `gsap.ticker`, and
  connects it to `ScrollTrigger.update`. Anchor links scroll through Lenis.
- Animations: hero text and CTAs stagger in on load, sections fade and rise with ScrollTrigger, the hero channel
  visual loops gently, one pinned section scrubs through the four channels, and the pricing cards stagger in.
- With `prefers-reduced-motion: reduce`, Lenis is not started and the animations jump to their final state.
  `gsap.matchMedia()` handles this.
- All content is in the server-rendered HTML. Animation only changes how it appears, never whether it appears.

### Status: data

New Prisma models with no tenant fields:

- `StatusCheck`: `component`, `ok`, `latencyMs`, `checkedAt`. Raw results are kept for 48 hours, then pruned by the
  same cron.
- `StatusDay`: `component`, `day` (UTC date), `checks`, `failures`, `latencySum`. Unique on (`component`, `day`)
  and upserted on every check. It feeds the 90-day bars without scanning raw rows.
- `StatusIncident`: `title`, `impact` (`degraded` | `partial_outage` | `major_outage` | `maintenance`), `status`
  (`investigating` | `identified` | `monitoring` | `resolved`), `components` (string array), `startedAt`,
  `resolvedAt?`.
- `StatusIncidentUpdate`: `incidentId`, `status`, `body`, `createdAt`, `adminId`.

Components are a fixed list in `packages/shared` (id, public name, group), using string unions, not enums:

| id | Public name | Check |
|---|---|---|
| `api` | API | the check ran at all (the cron runs inside the API) |
| `database` | Database | `SELECT 1` |
| `redis` | Realtime and rate limits | `shared.ping()` |
| `jobs` | Background jobs | the newest `workflow-sweep` run (or a heartbeat row) is under 3 minutes old |
| `ai` | AI models | a cheap reachability call to the platform's default LLM provider (no completion) |
| `voice` | Voice calls | reachability of the platform's telephony, STT and TTS providers |
| `whatsapp` | WhatsApp | reachability of the configured platform provider |
| `webchat` | Web chat | the API serves `/widget.js` |
| `email` | Email | reachability of the platform email provider |

A component whose provider is not configured in `.env` is **not monitored**. It is left off the public page instead
of showing as down or up. Each check has a 5-second timeout. Error details go to the server log only.

### Status: rules

- **Component state now:** an open incident naming the component sets its state to the incident's `impact`.
  Otherwise the last 3 checks decide: all OK means `operational`, some failed means `degraded`, all failed means
  `major_outage`. No check in the last 5 minutes means `unknown`.
- **Overall:** the worst component state. `unknown` counts only if every component is unknown.
- **Day bar:** a day with no checks is grey ("No data"). Otherwise uptime is `(checks - failures) / checks`.
  At least 99.9% uses `success`, at least 99% uses `warning`, and anything lower uses `destructive`. A day with an
  incident of `major_outage` impact is at least `destructive`. The tooltip shows the date, the uptime % and that
  day's incident titles.
- Overall uptime per component is shown over 90 days, with no-data days left out of the average.

### Status: API

- `GET /status/summary` is public: `{ status, updatedAt }`. Cache it for 30 seconds in memory and send
  `Cache-Control: public, max-age=30`.
- `GET /status` is public: components (id, name, group, state, 90 days of `{ day, uptime | null, incidents }`), open
  incidents with updates, and resolved incidents from the last 14 days. Same caching.
- Platform admin, under the existing `/platform` auth: `GET/POST /platform/status/incidents`,
  `POST /platform/status/incidents/:id/updates` (which also sets the status, and `resolvedAt` on `resolved`), and
  `PATCH /platform/status/incidents/:id` (title, impact, components). Every write goes in the platform audit log.
- Add an Inngest schedule `status-check` (cron, 1 minute) to `jobs.ts`. It runs all checks in parallel, writes
  `StatusCheck` rows, upserts `StatusDay` and prunes raw rows older than 48 hours.
- *(Builder's call)* Without Inngest, the in-process backend runs no schedules. Add the same check to an in-process
  1-minute timer, following the evaluation sweep in `app.ts` (`!queued() && !options.authenticate`). Several API
  processes would each run the timer, so each run first claims the minute in Postgres: an insert into a
  `StatusRun(minute)` table with a unique key. Only the process that wins the claim checks and writes.
- *(Builder's call)* The `jobs` component uses a heartbeat row that `workflow-sweep` and the in-process runner update.
  It does not read Inngest run history, so it works with both backends.

### Status: UI

- **Footer badge** (client component): fetches `/status/summary` on mount and every 60 seconds. It shows a coloured
  dot and text ("All systems normal", "Degraded performance", "Partial outage", "Major outage", "Under maintenance")
  and links to `/status`. On a fetch failure it shows "Status unavailable" with a muted dot. Build it with Badge,
  Tooltip and the theme tokens.
- **`/status` page** (public, marketing layout): a banner with the overall state; components grouped, each with its
  current state and a row of 90 day-bars (Tooltip on each bar); an "Active incidents" section; and "Past incidents"
  for the last 14 days with timestamped updates. It is server-rendered and cached for 30 seconds. `cacheComponents`
  is on, so this uses `"use cache"` with `cacheLife`, not `export const revalidate`. Use Card,
  Badge, Tooltip and Separator. The bars are small styled spans or a Chart, not hand-drawn SVG.
- **`/platform` incidents page:** list, create, post update, resolve, using the existing platform page patterns
  (`PageHeader`, Card, Dialog, form components).

### Hostname

*(Builder's call)* The landing page is served by the dashboard's Vercel project, on whatever domain points at it.
`NEXT_PUBLIC_SITE_URL` (add it to `.env.example`) sets `metadataBase`, canonical URLs, the sitemap and the Open Graph
URLs. Pointing the apex domain at the project, and adding it to Clerk's allowed origins, are deploy steps for the owner.
The footer badge fetches `/status/summary` from the browser, so the API's CORS must allow that origin. Allow any origin
on the two public `GET /status*` routes only. They carry no credentials or private data.

### Quality bar

- SEO: `metadata` per page, an Open Graph image (Next `opengraph-image`), `sitemap.ts` and `robots.ts` that list
  `/` and `/status`.
- Lighthouse on `/` (mobile): Performance ≥ 90, Accessibility ≥ 95. No layout shift from animations.
- It works at 360 px width with no horizontal scroll, and is fully usable from the keyboard.
- Tests: API tests for the status rules (component state, overall state, day colour thresholds, no data),
  the public endpoints (no secrets in output, caching header), incident admin auth (403 without a platform session),
  and the cron writing rows. Check that `/` is public, that a signed-in `/` redirects, and that `/dashboard` stays protected.
- Update `docs/STATUS.md`, `docs/ARCHITECTURE.md` (routes, models, the status cron) and `docs/DECISIONS.md`
  (landing in the dashboard app, own status page and its known limit).

## Left to the builder

- Exact headline and section copy, within the anti-goals above.
- The exact visual for the hero and the pinned channel section.
- Which call counts as "reachability" for each provider, as long as it is cheap, has no side effects and
  sends no message.
- Whether `jobs` uses the Inngest run history or a heartbeat row written by `workflow-sweep`.
- The fonts: keep the current app fonts, or add a monospace accent through `next/font`.
