# Switch from Clerk to Better Auth: design and plan

**Status:** ready to build. Nothing is built yet. The owner said on 2026-12-16 that they will open a new session and say
"implement it": that is the approval. Start at task 1 and work through the tasks in order.

## Start here (for the session that builds this)

- **Branch:** `feat/better-auth` (local, not pushed), cut from `feat/developer-tools`. It already contains Phase G2, so the
  work does not wait for pull request #50 to be merged. Do not merge #50 or push without asking.
- **Choices already made:** the platform admin login stays separate. Email stays on Resend. "Continue with Google" is
  built but hidden until its two settings exist. Existing accounts are copied from Clerk with the same ids.
- **Rules:** CLAUDE.md applies. Also: do not start Docker or `pnpm infra:up`. Before any migration or database test, run
  `npx prisma migrate status` in `packages/database` and stop if the host is `neon.tech` (production). Never read `.env`;
  ask the owner to add `BETTER_AUTH_SECRET`. No browser automation: the owner checks the pages.
- **Stop and ask** before running the Clerk import against any database, and before removing Clerk (task 8).
- **Do not touch** the owner's untracked files: `.superpowers/`, `docs/handbook/~$*.docx`,
  `packages/database/scripts/seed-dummy.tmp.ts` (it is also the only thing failing root `pnpm lint`).

### What the code does today

| Where | What to know |
|---|---|
| `apps/api/src/auth.ts` | `Authenticate` is **synchronous** (`getAuth(req)`), and is called by `guards()` and by the suspension hook in `platform/routes.ts`. So the new identity must be resolved earlier, in an `onRequest` hook, and only read here |
| `apps/api/src/app.ts` (about line 220) | Registers `clerkPlugin` unless `options.authenticate` is given (tests). CORS allows credentials only for `/platform/` |
| `apps/api/src/testing.ts` | Tests send `x-test-user`, `x-test-org`, `x-test-role` headers through `headerAuth`. Keep this, so existing tests do not change |
| `packages/shared/src/workspace.ts` | `ADMIN_ROLE = "org:admin"`. Map owner and admin to it |
| `apps/api/src/assistant.ts` | Avo calls our own routes with the caller's `authorization` header, so the hook must also run for injected requests |
| `apps/api/src/workspaces.ts` | `GET /workspaces` creates the organization row and the default workspace on first use |
| `apps/api/src/public/webhooks.ts` | Skips organizations whose id starts with `org_test_` |
| `apps/dashboard/src/lib/api.ts`, `lib/live.tsx`, `calls/recording.tsx`, `customers/page.tsx` | Send `Authorization: Bearer ${await getToken()}` straight to the API |
| `apps/dashboard/src/components/app-shell.tsx`, `app/(app)/settings/page.tsx`, `app/(auth)/*` | Clerk's ready-made screens, to be replaced |

### Better Auth facts checked on 2026-12-16 (version 1.7.30, MIT; supports Prisma 7, Next.js 16, React 19)

- Docs are readable as Markdown by adding `.md`, for example `https://better-auth.com/docs/plugins/organization.md`. Also
  `docs/integrations/fastify`, `docs/adapters/prisma`, `docs/plugins/jwt`, `docs/concepts/rate-limit`,
  `docs/guides/clerk-migration-guide`.
- The token comes from the JWT plugin. Its default life is 15 minutes and its default payload is the whole user: set 5
  minutes and a payload of only user, session and organization id.
- The organization table is mapped with `organization({ schema: { organization: { modelName } } })`.
- Invitations last 48 hours by default and organizations are limited to 100 members: set 7 days, and raise the limit.
- Accepting an invitation does not need a verified email by default: set `requireEmailVerificationOnInvitation: true`.
- Rate limiting is off outside production and counts in memory by default. Behind a proxy it cannot find the client
  address by itself: the Fastify route must overwrite its own header with `req.ip`, named in `ipAddressHeaders`.
- Calling `auth.api.*` directly skips the origin and CSRF checks. Browser requests must go through `auth.handler`.
- Do not await the sending of login emails in a way that shows, by timing, whether an email exists.
- Passwords are hashed with scrypt; Clerk uses bcrypt, which is one reason passwords are not copied.

## Goal

Customers sign in through our own server and database instead of Clerk. When this is done, `@clerk/*` is gone from the
repository and every page works as it does today.

**Why:** Phase H sells the product under resellers' names. Clerk charges for removing its branding, for each extra
domain and past 100 active organizations. There are no real customers yet, so nobody has to be migrated.

**Not in this change:** reseller branding and custom domains (Phase H), SSO, SMS login, passkeys, two-factor login for
customers. The app has none of these today. The platform admin login is not changed (see "Platform login").

## Approaches

| | How | Verdict |
|---|---|---|
| **A. Better Auth in the API, short-lived tokens** | Login cookie on the dashboard's address; the browser swaps it for a 5-minute token that it sends to the API, as it does with Clerk | **Chosen.** The API, uploads, recordings and live events keep working the same way |
| B. Cookie only, all API traffic through the dashboard | Next.js forwards every request | Uploads, recordings and live event streams would all pass through the dashboard server |
| C. Cookie shared between `app.` and `api.` subdomains | One cookie for both | Breaks when a reseller uses its own domain |

## Design

**Where it runs.** Better Auth 1.7 (exact version pinned) runs inside `apps/api` at `/api/auth/*`. The dashboard
forwards `/api/auth/*` to it, the way `/api/platform/*` is forwarded today, so the login cookie belongs to the
dashboard's own address and is `HttpOnly`.

**How the API knows who is calling.** A request hook reads the token, checks it, then reads the session and the
membership from the database in one query. The result feeds the existing `Authenticate` function, so `guards()` and
every route stay unchanged. Consequences:

- Removing a member, changing a role or signing out everywhere takes effect on the next request.
- The organization still comes only from the verified session, never from the request.
- `/v1`, `/mcp`, web chat, webhooks and `/platform` do not use this hook.

**Data.** New tables: `User`, `AuthSession`, `AuthAccount`, `AuthVerification`, `AuthKey`, `AuthRateLimit`, `Member`,
`Invitation`. The existing `Organization` table is used as Better Auth's organization table and gains `slug`, `logo`
and `metadata`. Its ids do not change, so no tenant data moves. New organization ids keep the `org_` prefix, without a
second underscore (`org_test_` marks test data).

**Roles.** Owner (who created the organization), admin and member. Owner and admin both map to today's admin role, so
no permission check changes. The last owner cannot leave or be demoted.

**Emails** go through the existing Resend sender: verify address, reset password, invitation. Without
`RESEND_API_KEY` the link is written to the API log in development only, never in production.

**Security settings**

- Email must be verified before the first login, and before an invitation is accepted.
- An invitation works only for the invited email, once, for 7 days.
- Passwords: 12 to 128 characters. A password reset signs out every other session.
- Sessions last 7 days and renew with use.
- Login, sign-up and reset are rate limited per address, counted in Postgres. The API sets the client address itself;
  an address sent by the browser is ignored.
- Login and reset give the same answer whether or not an email exists.
- Deleting an organization needs the owner and the typed name, and is refused while a subscription is active.

**Landing page.** It must not load login code. A small cookie that says only "signed in" (no secret) replaces Clerk's
for choosing between "Dashboard" and "Sign in". It grants nothing.

## Platform login

It stays as it is. It never used Clerk, costs nothing, and has its own accounts, cookie, encryption key and mandatory
authenticator code. A platform admin can reach every organization, so this login should not share code, tables or
secrets with the customer login: one bug in the shared part would open everything (DECISIONS.md, Phase 19).

Three things on the platform side do change, because they ask Clerk today: the member list of an organization is read
from our database, deleting an organization deletes it directly, and the `/webhooks/clerk` route is removed.

## Tasks

Each task ends with typecheck, lint and its tests passing, and one commit. Branch: `feat/better-auth`.

### 1. Database
- [ ] `packages/database/prisma/schema.prisma` and one migration: the new tables; `Organization.slug` filled from the
      id for existing rows, then unique.
- [ ] `pnpm db:generate`. Apply only to the development database, after confirming its host.

### 2. Auth server
- [ ] New `apps/api/src/identity.ts`: Better Auth with the organization and JWT plugins, Prisma adapter, security
      settings above, organization hooks (id, default workspace, deletion guard).
- [ ] "Continue with Google" when `AUTH_GOOGLE_CLIENT_ID` and `AUTH_GOOGLE_CLIENT_SECRET` are set; a Google account joins an
      existing user only when Google says the email is verified.
- [ ] New emails in `apps/api/src/email-templates.ts`: verify, reset, invitation.
- [ ] `apps/api/src/app.ts`: the `/api/auth/*` route and the request hook, in place of the Clerk plugin. Tokens,
      cookies and passwords are redacted from logs.
- [ ] `apps/api/src/auth.ts`: `Authenticate` reads what the hook resolved. Test identities (`testing.ts`) keep working.

### 3. Security tests (`apps/api/src/identity.test.ts`)
- [ ] A user of organization A gets 404 or 403 for B's data, also after trying to switch to B.
- [ ] A removed or demoted member loses access on the next request.
- [ ] An invitation fails for another email, an unverified email, a second use and after it expires.
- [ ] Expired, altered and signed-out tokens are refused.
- [ ] Unverified users cannot sign in. A used or expired reset link fails.
- [ ] The last owner cannot leave. A member cannot invite, change roles or delete.
- [ ] Rate limits hold when the browser sends a false client address.

### 4. Platform admin and leftovers in the API
- [ ] `apps/api/src/platform/routes.ts`: members from our tables, direct deletion with its audit row, no webhook.
- [ ] `marketplace.ts`, `workspaces.ts`, `member-phones.ts`: remove what assumed Clerk. Update `platform.test.ts`.

### 5. Dashboard session
- [ ] New `apps/dashboard/src/lib/auth-client.ts` and a `useAuth()` with today's shape (`userId`, `orgId`, `orgRole`,
      `getToken`, `isLoaded`), so the files that only read the session change one import.
- [ ] Token kept in memory only, renewed before it expires, dropped on sign-out and on switching organization.
- [ ] `next.config.ts` forwards `/api/auth/*`; `proxy.ts`, `public-paths.ts`, `account-buttons.tsx` use the new cookies.

### 6. Dashboard pages (shadcn/ui only)
- [ ] Sign in, sign up, verify email, forgot password, reset password, accept invitation.
- [ ] Organization switcher and "Choose an organization" (create, or accept a pending invitation).
- [ ] Settings > Organization: name, members, roles, invitations, leave, delete.
- [ ] Settings > Profile: name, email, password, signed-in devices.
- [ ] `nav-user.tsx`, `members.ts`, `team-phones.tsx`.

### 7. Copy the existing accounts from Clerk
- [ ] A one-time command, `pnpm --filter @workforce/api auth:import-clerk`, reads users, organizations and memberships
      from Clerk and writes them to the new tables **with the same ids**, so data, roles, assignments and saved phones
      stay linked. It only reads from Clerk, shows what it will write, asks first, and can be run again safely.
- [ ] Passwords are not copied: each person sets a new one through "Forgot password". Only emails Clerk has verified are
      marked verified. Clerk's creator of an organization becomes its owner, if still an admin; otherwise its first admin.
- [ ] Test: ids and roles are kept, a second run changes nothing, an unverified email stays unverified.

### 8. Owner checks in a browser, then Clerk is removed
- [ ] Owner checks: sign up, verify, create an organization, invite a second email, accept, switch, reset password, sign
      out, open a page while signed out.
- [ ] Remove the `@clerk/*` packages, the `CLERK_*` variables and the comments naming Clerk.
- [ ] Update STATUS, ARCHITECTURE, DECISIONS, DEPLOYMENT and `.env.example`. Run the full API test suite.

## New settings

| Variable | Needed |
|---|---|
| `BETTER_AUTH_SECRET` | Yes. `openssl rand -base64 32`. Changing it signs everyone out |
| `RESEND_API_KEY`, `RESEND_FROM` | Yes in production: without email nobody can verify or reset |
| `AUTH_GOOGLE_CLIENT_ID`, `AUTH_GOOGLE_CLIENT_SECRET` | Only for "Continue with Google"; without them the button is hidden |

## Risks

| Risk | Handling |
|---|---|
| A login bug exposes another organization's data | Task 3 is written before the pages; `guards()` is unchanged |
| A security hole is found in Better Auth | Exact version pinned; someone must watch its advisories and update quickly |
| Email is down, so nobody can sign up or reset | People already signed in are not affected; the status page already checks Resend |
| Resend's free plan allows 100 emails a day | Enough for launch; watch it when inviting whole teams |

**Going back:** until task 8, Clerk returns by reverting the branch. The migration only adds, so it can stay.
