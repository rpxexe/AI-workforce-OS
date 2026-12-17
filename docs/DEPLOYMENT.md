# Deployment

How to put AI Workforce OS on the internet. Two options: **A** (managed services, least upkeep) or **B** (one VPS,
cheapest). Pick one.

## What runs where

| Piece | Needs | Why |
|---|---|---|
| Dashboard (`apps/dashboard`, Next.js 16) | Any Next.js host | Plain web app. |
| API (`apps/api`, Fastify) | A server that **stays running** and allows **WebSockets** | Phone calls hold a WebSocket for the whole call; the workflow runner runs inside the process. Serverless (Vercel functions, Lambda) will not work. |
| PostgreSQL 17 | The **pgvector** extension | Knowledge search uses vectors. |
| Resend | A verified sending domain | Confirmation, password and invitation emails. Without it nobody can sign up. |
| Redis | Yes in production | `REDIS_URL`: durable background jobs on BullMQ (memory learning, WhatsApp/email answers, workflow sleeps, schedules), plus live dashboard events, rate limits, widget presence and model cooldowns shared across instances. Must keep its data (persistence on) and use `maxmemory-policy noeviction`; queued jobs live there. Without it, jobs run in the API process and a restart loses work in flight. |

Requirements: Node **22.18 or newer** (the API runs TypeScript directly), pnpm **10.32.1**.

## Before you start

1. **Fix the API start script.** `apps/api/package.json` has `"start": "node --env-file=../../.env src/server.ts"`.
   Node refuses to start when that file is missing, and hosts give variables directly, not as a file. Either change it
   to `node --env-file-if-exists=../../.env src/server.ts` or use `node src/server.ts` as the start command on the host.
2. **Buy or pick a domain**, e.g. `yourdomain.com`. You will use:
   - `app.yourdomain.com` for the dashboard
   - `api.yourdomain.com` for the API
3. **Generate two keys** with the command below, one each for `BETTER_AUTH_SECRET` (customer sign-in; to change it,
   also run `DELETE FROM "AuthKey";`, or nobody can use the app; everyone signs in again) and `AI_CREDENTIALS_KEY` (seals organizations' provider keys; keep it safe, losing it loses every saved
   connection):
   ```bash
   openssl rand -base64 32
   ```

---

## Option A: managed services

Dashboard on Vercel, API on Railway (Render or Fly.io work the same way), database on Neon (or Supabase, or Railway
Postgres).

### 1. Database

1. Create a Postgres database on Neon. pgvector is available there; the migrations enable it.
2. Copy the connection string. That is `DATABASE_URL`.
3. Apply the migrations from your machine:
   ```bash
   DATABASE_URL="<the connection string>" pnpm --filter @workforce/database exec prisma migrate deploy
   ```
   Run this again after every release that adds a migration (`packages/database/prisma/migrations`).

### 2. Sign-in

1. In Resend, verify your domain and copy the API key (`RESEND_API_KEY`); choose the sender (`RESEND_FROM`).
2. Optional, for "Continue with Google": in Google Cloud create an OAuth client of type Web application with the redirect
   address `https://app.yourdomain.com/api/auth/callback/google`, and copy its id and secret (`AUTH_GOOGLE_CLIENT_ID`,
   `AUTH_GOOGLE_CLIENT_SECRET`).

### 3. API on Railway

1. New project, deploy from the GitHub repo.
2. Settings:
   - Root directory: repository root (the API imports the workspace packages)
   - Build command: `pnpm install --frozen-lockfile && pnpm db:generate`
   - Start command: `cd apps/api && node src/server.ts`
   - Node version: 22.18+ (set `NIXPACKS_NODE_VERSION=22` or an `engines` aware builder)
3. Add a custom domain: `api.yourdomain.com`.
4. Set the environment variables (see [Environment variables](#environment-variables)).
5. Deploy. Check `https://api.yourdomain.com` answers.

### 4. Dashboard on Vercel

1. Import the GitHub repo.
2. Root directory: `apps/dashboard`. Vercel detects Next.js and pnpm.
3. Environment variables:
   - `NEXT_PUBLIC_API_URL=https://api.yourdomain.com`
4. Add the domain `app.yourdomain.com`.
5. Deploy.

### 5. Redis (background jobs)

1. In Railway, add a Redis service to the project (a fixed-price Redis elsewhere works too; avoid per-request
   pricing, since BullMQ workers poll Redis even when idle).
2. Turn persistence on and set `maxmemory-policy noeviction`. Railway's Redis keeps its data by default.
3. Set `REDIS_URL` on the API to its private URL and redeploy. The API logs no job errors at start, and within a
   minute the status page's "Background jobs" component turns operational.

---

## Option B: one VPS

One server (Hetzner, DigitalOcean; 2 vCPU / 4 GB is enough to start) running everything with Docker Compose and
Caddy for HTTPS. You handle updates, backups and uptime yourself.

1. Create the server (Ubuntu), install Docker and Node 22.18+ with pnpm (`corepack enable`).
2. Point `app.yourdomain.com` and `api.yourdomain.com` (A records) at the server's IP.
3. Clone the repo, create `.env` from `.env.example` with production values (see below).
4. Start Postgres with pgvector. Use the repo's `docker-compose.yml` but **change the password** and **remove the
   public port** (`ports: ["5432:5432"]`) so the database is not reachable from the internet:
   ```bash
   docker compose up -d postgres
   ```
5. Install, migrate, build:
   ```bash
   pnpm install --frozen-lockfile
   pnpm db:generate
   pnpm --filter @workforce/database exec prisma migrate deploy
   pnpm --filter @workforce/dashboard build
   ```
6. Run the API and dashboard as services that restart on crash and boot, e.g. with pm2:
   ```bash
   npm i -g pm2
   pm2 start "pnpm --filter @workforce/api start" --name api
   pm2 start "pnpm --filter @workforce/dashboard start" --name dashboard
   pm2 save && pm2 startup
   ```
7. Install Caddy and use this `Caddyfile` (HTTPS certificates are automatic; WebSockets pass through):
   ```
   app.yourdomain.com {
     reverse_proxy localhost:3000
   }
   api.yourdomain.com {
     reverse_proxy localhost:4000
   }
   ```
8. Add Redis to the Compose file (`redis:7-alpine` with `--appendonly yes --maxmemory-policy noeviction`) and set `REDIS_URL`.
9. **Backups:** schedule a daily `pg_dump` to off-server storage. Without it a disk failure loses all data.

---

## Environment variables

Names are in `.env.example`. Production values:

**Required**

| Variable | Value |
|---|---|
| `DATABASE_URL` | Production Postgres connection string |
| `API_PORT` | Port the host expects (Railway sets `PORT`; map it, or use 4000 on a VPS) |
| `DASHBOARD_ORIGIN` | `https://app.yourdomain.com` (CORS: the API only accepts the dashboard from here) |
| `PUBLIC_URL` | `https://api.yourdomain.com` (used in webhook and call stream URLs) |
| `NEXT_PUBLIC_API_URL` | `https://api.yourdomain.com` (dashboard) |
| `BETTER_AUTH_SECRET` | The sign-in key generated above |
| `RESEND_API_KEY`, `RESEND_FROM` | Sign-in emails |
| `TRUST_PROXY` | `true` behind Vercel, Railway or Caddy: sign-in limits count the visitor's address |
| `AI_CREDENTIALS_KEY` | The credentials key generated above |
| `AI_PROVIDER`, `AI_MODEL`, `OPENROUTER_API_KEY` | The platform's default AI model |
| `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL` | Knowledge embeddings |
| `REDIS_URL` | Redis for background jobs (step 5) |

**Only for features you use**

| Feature | Variables |
|---|---|
| Several API instances | `REDIS_URL` (a real Redis; `rediss://` for TLS). Never `redis://localhost` on a host that has no Redis: live notifications would be lost |
| Phone calls | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` or `TELNYX_*`; `DEEPGRAM_API_KEY`; `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`; `VOICE_NUMBER` |
| WhatsApp (Meta) | `META_WHATSAPP_ACCESS_TOKEN`, `META_APP_SECRET`, `META_WHATSAPP_VERIFY_TOKEN` |
| Email channel | `RESEND_WEBHOOK_SECRET` |
| "Continue with Google" | `AUTH_GOOGLE_CLIENT_ID`, `AUTH_GOOGLE_CLIENT_SECRET` |
| Other AI providers | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, ... |

Organizations can also connect their own providers in Settings; those keys are stored sealed in the database, not in
these variables.

Never commit `.env`. Set variables in the host's dashboard.

## Webhooks

After the API is live, enter these URLs in each provider's console (replace the base with your `PUBLIC_URL`):

| Provider | URL |
|---|---|
| Twilio / Telnyx voice: incoming call | `https://api.yourdomain.com/voice/twilio/inbound` (or `/voice/telnyx/inbound`) |
| Twilio / Telnyx voice: status callback | `https://api.yourdomain.com/voice/twilio/status` (or `/voice/telnyx/status`) |
| WhatsApp (Meta): callback URL and verify token | `https://api.yourdomain.com/channels/whatsapp/meta/webhook` with `META_WHATSAPP_VERIFY_TOKEN` |
| WhatsApp (Twilio / Telnyx) | `https://api.yourdomain.com/channels/whatsapp/twilio/webhook` (or `/telnyx/`) |

Organizations' own phone, WhatsApp and Resend connections show their webhook URLs in Settings.

## Check after deploying

1. Open `https://app.yourdomain.com`, sign up, create an organization.
2. Create an AI employee, publish it, send a test chat message: a reply means the API, database and AI key work.
3. Upload a small PDF to Knowledge; it should reach "Ready" (embeddings and storage work).
4. Send a test chat with a customer, then open Customers: the customer and their memories appear (background jobs work).
5. If you use phone calls: call `VOICE_NUMBER` and talk to the employee.
6. Watch the API logs for errors during all of the above.

## Updating

1. Push to `main`.
2. Option A: Railway and Vercel redeploy on their own. Option B: `git pull`, `pnpm install`, rebuild the dashboard,
   `pm2 restart all`.
3. If the release added a migration, run `prisma migrate deploy` (step 1.3) **before** the new API starts.

## Scaling later

Run one API instance until you need more. Before running two or more, set `REDIS_URL` (shared live events, rate
limits, presence and model cooldowns) (this also moves background jobs to BullMQ, which answers a customer's messages in order across instances;
the in-process fallback orders them per instance). Still per instance: Test
Connection deduplication (a double click may test twice), routing latency averages, and the suspension cache.
