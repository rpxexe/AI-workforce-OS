# Deployment Quick Start

Recommended production setup for AI Workforce OS (Avoxbot), checked 2026-11-30:

| Part | Host | Why |
|---|---|---|
| Dashboard (`apps/dashboard`, Next.js 16) | **Vercel Pro** ($20/seat; Hobby is non-commercial only) | Best Next.js hosting |
| API (`apps/api`, Fastify) | **Render Starter** ($7/mo) or **Railway Hobby** ($5/mo incl. $5 usage) | Must be always-on: phone-call WebSockets (up to 30 min), SSE, in-process timers. Cannot run on Vercel. |
| Database | **Neon** Postgres (pgvector on every plan) | Already the production database |
| Background jobs | **Redis** for BullMQ (e.g. a Redis service on Railway) | Durable jobs and state shared by API instances; without it jobs run in the API process and are lost on restart. Inngest was dropped on 2026-12-08: its free tier is far below the ~340k runs a month the minute schedules make |

Lowest-cost alternative: API **and** dashboard as two services on Railway Hobby (plus a Redis service there) + Neon Free (about $5-15/month). Free tiers that sleep (Render free, Railway Free plan) break phone calls and timers.

## 1. Database (Neon)

1. neon.com > New Project (Postgres 17, region near your API host).
2. Copy two connection strings: **pooled** (host contains `-pooler`) for the app, **direct** for migrations.
3. Apply all migrations from your machine:

```bash
corepack enable && pnpm install
DATABASE_URL='<direct url>' pnpm --filter @workforce/database exec prisma migrate deploy
```

## 2. API (Render)

New > Web Service > this repo, branch `main`:

| Setting | Value |
|---|---|
| Root Directory | *(empty)* |
| Build Command | `corepack enable && pnpm install --frozen-lockfile` |
| Start Command | `pnpm --filter @workforce/api start` |
| Instance | Starter or larger |
| Health Check Path | `/health` |
| Pre-Deploy Command (optional) | `DATABASE_URL=$DIRECT_DATABASE_URL pnpm --filter @workforce/database exec prisma migrate deploy` |

Environment (placeholders):

```env
NODE_VERSION=24
API_PORT=10000                      # the code reads API_PORT, not PORT
DATABASE_URL=<neon pooled url>
DIRECT_DATABASE_URL=<neon direct url>   # only for the pre-deploy command
DASHBOARD_ORIGIN=https://app.example.com
PUBLIC_URL=https://api.example.com      # or https://<service>.onrender.com
TRUST_PROXY=true
BETTER_AUTH_SECRET=<openssl rand -base64 32>   # customer sign-in
RESEND_API_KEY=re_xxxx                        # sign-in emails
RESEND_FROM=Name <hello@example.com>
OPENROUTER_API_KEY=sk-or-v1-xxxx
AI_CREDENTIALS_KEY=<openssl rand -base64 32>   # keep forever, back it up
REDIS_URL=redis://default:PASSWORD@HOST:6379   # BullMQ jobs; keep data, noeviction
```

Check: `curl https://<api>/health` returns `{"status":"ok","db":"ok"}`.

*(Railway instead: same build/start commands, set `PORT=4000` and `API_PORT=4000`, Generate Domain, Healthcheck Path `/health`.)*

## 3. Dashboard (Vercel)

Add New > Project > import the repo:

| Setting | Value |
|---|---|
| Root Directory | `apps/dashboard` (keep "Include files outside the root directory" on) |
| Framework | Next.js |
| Install / Build / Output | defaults (pnpm workspace install, `next build`, `.next`) |
| Node.js | 24.x |
| Env | `NEXT_PUBLIC_API_URL=https://api.example.com` |

Then set the API's `DASHBOARD_ORIGIN` to the dashboard URL (no trailing slash) and restart the API.

## 4. Sign-in

Nothing to set up outside the API: customers' accounts are in the database. Verify your sending domain in Resend, or nobody can confirm an address or reset a password. Optional "Continue with Google": an OAuth client (type Web application) with the redirect address `https://app.example.com/api/auth/callback/google`, then `AUTH_GOOGLE_CLIENT_ID` and `AUTH_GOOGLE_CLIENT_SECRET` on the API.

## 5. Redis (background jobs)

Create a Redis 6.2+ service (on Railway: New > Database > Redis) and put its URL in the API's `REDIS_URL`. It must keep its data: turn persistence on and set `maxmemory-policy noeviction`, or queued jobs and per-customer order are lost. Avoid serverless Redis billed per command: BullMQ polls all the time. Nothing to sync: every API process registers the schedules (in UTC) when it starts. Failed jobs are logged, and the last 5,000 stay in Redis.

## 6. Optional webhooks

| Service | URL |
|---|---|
| Stripe | `PUBLIC_URL/billing/stripe/webhook` |
| Resend | `PUBLIC_URL/channels/email/resend/webhook` |
| WhatsApp | `PUBLIC_URL/channels/whatsapp/<meta\|twilio\|telnyx>/webhook` |
| Phone numbers | set automatically when added; press **Reconnect** after changing PUBLIC_URL |

## 7. Smoke test

1. Open the dashboard > sign up > create an organization > the Default workspace loads.
2. Employees > New employee > Test chat "Hello" > a streamed reply.
3. Knowledge > New source > upload a PDF > status Ready.
4. Publish the employee > Channels > Web chat > Open preview > chat works.

## Troubleshooting

| Symptom | Fix |
|---|---|
| API exits `DATABASE_URL is not set` / `Missing in .env: ...` | Add the variables on the host |
| "No open ports detected" / 502 | `API_PORT` must match the platform port |
| Browser CORS errors | `DASHBOARD_ORIGIN` exactly equals the dashboard origin |
| Dashboard calls `localhost:4000` | Set `NEXT_PUBLIC_API_URL` and **redeploy** |
| `extension "vector" is not available` | Use Neon or a pgvector image/template |
| 503 when connecting providers/webhooks | Set `AI_CREDENTIALS_KEY` (32+ chars) |

Full details: `PROJECT_DEPLOYMENT_AND_TECHNICAL_DOCUMENTATION.docx`, chapters 3-8 and 15.
