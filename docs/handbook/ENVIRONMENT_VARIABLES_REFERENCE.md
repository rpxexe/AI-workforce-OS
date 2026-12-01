# Environment Variables Reference

AI Workforce OS (Avoxbot). Verified against the source on 2026-11-30 (commit d46648f). One `.env` at the repository root is read by the API (`--env-file`), Prisma (`prisma.config.ts`) and the dashboard (`next.config.ts`). On hosting platforms set the variables in each service's settings instead.

> Only `NEXT_PUBLIC_*` variables reach the browser, and they are baked in at build time. Never give a secret that prefix. Every value below is a placeholder.

## Which service needs what

| Service | Variables |
|---|---|
| Dashboard | NEXT_PUBLIC_API_URL, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, CLERK_SECRET_KEY |
| API | everything else, plus both Clerk keys |
| Migrations | DATABASE_URL (direct, non-pooled) |

## Core: database

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `DATABASE_URL` | Required | PostgreSQL connection string (pgvector extension needed). Every table lives here. | Importing @workforce/database throws "DATABASE_URL is not set": the API does not start. prisma generate still works. | No | packages/database/src/index.ts; packages/database/prisma.config.ts | Local: docker-compose.yml values (postgresql://workforce:workforce@localhost:5432/workforce). Production: Neon dashboard > Connect (use the -pooler host for the app, the direct host for migrations). | `postgresql://USER:PASSWORD@HOST:5432/DBNAME?sslmode=require` |

## Core: API server

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `API_PORT` | Optional | Port the Fastify API listens on (host is always 0.0.0.0). | Defaults to 4000. | No | apps/api/src/server.ts | Choose. On Render/Railway set it to the platform's port (API_PORT=$PORT on Railway, or 10000 on Render; see deployment chapters). The code does NOT read PORT. | `4000` |
| `DASHBOARD_ORIGIN` | Required in production | CORS: the only browser origin allowed to call tenant routes (/chat/* allows any). Also used to build links in billing redirects and handoff emails. | Defaults to http://localhost:3000; in production the dashboard's calls are blocked by CORS. | No | apps/api/src/app.ts | The dashboard's public URL, no trailing slash. | `https://app.example.com` |
| `PUBLIC_URL` | Conditional (voice, WhatsApp, email inbound, Stripe, Inngest, webhooks) | Public https address of the API. Used to build webhook URLs given to phone, WhatsApp, Resend, Stripe, Inngest, and the OpenAPI server URL. | Webhook URLs and signatures are unavailable; voice and WhatsApp cannot be set up; openapi.json has no server URL. | No | apps/api/src/app.ts; apps/api/src/public/routes.ts; packages/channels/src/index.ts | The API's public URL. In development an ngrok https URL for port 4000. | `https://api.example.com` |
| `TRUST_PROXY` | Optional (set behind a proxy) | Lets Fastify read the client IP from X-Forwarded-For so API-key IP allowlists see the real caller. | req.ip is the proxy's address; IP allowlists on API keys will not match. | No | apps/api/src/app.ts | "true" on Render/Railway/Fly (all sit behind a proxy), or a comma list of proxy ranges. | `true` |

## Core: dashboard

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `NEXT_PUBLIC_API_URL` | Required in production | Base URL the browser uses to call the API. | Defaults to http://localhost:4000; a deployed dashboard would call the visitor's own machine. | YES (inlined into the JS bundle at build time; redeploy after changing it) | apps/dashboard/src/lib/api.ts | Same value as the API's PUBLIC_URL. | `https://api.example.com` |

## Authentication (Clerk)

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Required | Identifies the Clerk application. Public by design. | API throws "Missing in .env: ..." at startup; dashboard cannot render sign-in. | YES (safe: publishable) | apps/api/src/app.ts; @clerk/nextjs (implicit) | dashboard.clerk.com > your application > API keys. Use pk_live_ in production (production instance with your domain). | `pk_test_xxxxxxxxxxxxxxxx` |
| `CLERK_SECRET_KEY` | Required | Verifies session tokens server-side. | API throws at startup; dashboard middleware fails. | NO: never prefix with NEXT_PUBLIC_ | apps/api/src/app.ts; apps/dashboard/src/proxy.ts (Clerk SDK) | Clerk dashboard > API keys. Enable Organizations in Clerk (the app requires an active organization). | `sk_test_xxxxxxxxxxxxxxxx` |

## AI models

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `AI_PROVIDER` | Optional | Platform model provider used when an organization has no model policy: openrouter (default), anthropic, openai, gemini, or groq/mistral/deepseek/xai/together/fireworks/huggingface. | Defaults to openrouter. An unknown value throws on the first chat. | No | apps/api/src/app.ts; packages/ai-provider/src/index.ts | Choose. | `openrouter` |
| `AI_MODEL` | Conditional (required for openai, gemini and other non-default providers) | Model id for the platform provider. | openrouter: openrouter/auto; anthropic: claude-opus-5-5; others throw "Name the ... model". | No | packages/ai-provider/src/index.ts | Provider's model list. | `openrouter/auto` |
| `AI_MAX_OUTPUT_TOKENS` | Optional | Reply length cap in tokens. | 16000. An invalid number throws. | No | packages/ai-provider/src/index.ts | Choose. | `16000` |
| `AI_TIMEOUT_MS` | Optional | Maximum time for one reply; a timed-out turn saves nothing. | 60000 (60 s). | No | apps/api/src/app.ts | Choose. | `60000` |
| `EMBEDDING_PROVIDER` | Optional | Embeddings for the knowledge base. Only openrouter exists. | openrouter. | No | packages/ai-provider/src/index.ts | Leave as openrouter. | `openrouter` |
| `EMBEDDING_MODEL` | Optional | Embedding model; must output 1536 dimensions (database column is vector(1536)). | openai/text-embedding-3-small. | No | packages/ai-provider/src/index.ts | Do not change after documents are indexed. | `openai/text-embedding-3-small` |
| `OPENROUTER_API_KEY` | Required with the default provider (also used for embeddings) | Key for OpenRouter chat and embeddings. | Each chat or upload fails with an auth error "OPENROUTER_API_KEY is not set" (not at startup). | No | packages/ai-provider/src/openai-compatible.ts | https://openrouter.ai/keys | `sk-or-v1-xxxxxxxx` |
| `ANTHROPIC_API_KEY` | Conditional (AI_PROVIDER=anthropic) | Key for Anthropic when it is the platform provider. | Auth error on first request. | No | Read by the Anthropic SDK (packages/ai-provider/src/anthropic.ts) | https://platform.claude.com | `sk-ant-xxxxxxxx` |
| `OPENAI_API_KEY / GEMINI_API_KEY` | Conditional | Keys when AI_PROVIDER is openai or gemini. | Auth error per request. | No | packages/ai-provider/src/index.ts | platform.openai.com / aistudio.google.com | `sk-xxxxxxxx` |
| `GROQ_API_KEY, MISTRAL_API_KEY, DEEPSEEK_API_KEY, XAI_API_KEY, TOGETHER_API_KEY, FIREWORKS_API_KEY, HF_TOKEN` | Conditional | Keys when AI_PROVIDER names one of these OpenAI-compatible services. | Auth error per request. | No | packages/ai-provider/src/index.ts | Each provider's console. | `(provider key)` |
| `<VENDOR>_BASE_URL (e.g. OPENROUTER_BASE_URL)` | Optional (not in .env.example) | Overrides a vendor's API base URL. | Vendor default. | No | packages/ai-provider/src/index.ts | Only for proxies/gateways. | `https://openrouter.ai/api/v1` |

## Security

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `AI_CREDENTIALS_KEY` | Strongly recommended (required for Settings connections, model routing keys, outgoing webhooks) | Server secret that seals (AES-256-GCM) organizations' provider credentials and webhook signing secrets; also signs call stream tokens when no platform phone account exists. | Under 32 characters counts as unset: connecting providers and creating webhook endpoints answer 503. | No | apps/api/src/ai.ts; apps/api/src/app.ts | Generate: openssl rand -base64 32. Keep it forever (losing it makes stored keys unreadable). | `(32+ random characters: openssl rand -base64 32)` |
| `AI_CREDENTIALS_KEY_PREVIOUS` | Optional (rotation only) | Old secret during rotation; rows open with either and are re-sealed with the new one. | No rotation. | No | apps/api/src/ai.ts | The previous AI_CREDENTIALS_KEY. | `(old key)` |

## Voice (phone calls)

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN` | Optional (platform phone account) | Platform Twilio account for calls and Twilio WhatsApp; also verifies Twilio webhook signatures. | Twilio off; voice routes answer 503 naming what is missing. | No | packages/telephony/src/twilio.ts; packages/channels/src/whatsapp-twilio.ts | console.twilio.com > Account info. | `ACxxxxxxxx / (auth token)` |
| `TELNYX_API_KEY / TELNYX_APP_ID / TELNYX_ACCOUNT_SID` | Optional | Platform Telnyx account (TeXML application). Account SID is looked up when empty. | Telnyx off (needs key + app id). | No | packages/telephony/src/telnyx.ts | portal.telnyx.com > API Keys; Voice > TeXML Applications. | `KEYxxxx / (TeXML app id) / (empty)` |
| `DEEPGRAM_API_KEY / DEEPGRAM_MODEL` | Conditional (live calls on platform speech) | Speech-to-text for calls and WhatsApp voice notes. | STT off: calls cannot be answered on platform speech; voice notes "Not transcribed". | No | packages/stt/src/index.ts | console.deepgram.com | `(key) / nova-3` |
| `ELEVENLABS_API_KEY / ELEVENLABS_VOICE_ID / ELEVENLABS_MODEL` | Conditional | Text-to-speech for calls. | TTS off. | No | packages/tts/src/index.ts | elevenlabs.io/app/settings/api-keys | `(key) / (voice id) / eleven_flash_v2_5` |

## Background jobs (Inngest)

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `INNGEST_DEV` | Optional (development) | Use the local Inngest dev server (pnpm inngest:dev). | With INNGEST_EVENT_KEY also empty, jobs run in-process (lost on restart). | No | apps/api/src/app.ts | Set 1 locally only. | `1` |
| `INNGEST_EVENT_KEY / INNGEST_SIGNING_KEY` | Recommended in production | Durable jobs on Inngest Cloud; functions served at PUBLIC_URL/api/inngest. | Jobs in-process: 1 s workflow polling, 5 s webhook timer, no daily improvement analysis. | No | apps/api/src/app.ts; Inngest SDK (signing key) | app.inngest.com > your app > Event Keys / Signing Key; then sync PUBLIC_URL/api/inngest. | `(event key) / signkey-prod-xxxx` |

## WhatsApp

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `TELNYX_PUBLIC_KEY` | Optional | Verifies Telnyx WhatsApp webhooks (Ed25519). | Telnyx WhatsApp off. | No | packages/channels/src/whatsapp-telnyx.ts | Telnyx Mission Control > Keys & Credentials > Public Key. | `(base64 public key)` |
| `META_WHATSAPP_ACCESS_TOKEN / META_APP_SECRET / META_WHATSAPP_VERIFY_TOKEN / META_GRAPH_VERSION` | Optional (all three for Meta) | Meta WhatsApp Cloud API: send, verify signatures, subscription handshake. | Meta WhatsApp off (webhook answers 503). | No | packages/channels/src/whatsapp-meta.ts | developers.facebook.com > app > WhatsApp > API Setup; App settings > Basic. | `(system user token) / (app secret) / (any string you choose) / v26.0` |

## Email (Resend)

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `RESEND_API_KEY / RESEND_FROM / RESEND_WEBHOOK_SECRET` | Optional | Sending email (send_email tool, workflow Message, handoff email, email channel) and receiving mail. | Test mode: emails are logged, not sent. | No | packages/channels/src/email-resend.ts; apps/api/src/app.ts | resend.com > API Keys; verified domain; webhook to PUBLIC_URL/channels/email/resend/webhook. | `re_xxxx / Support <support@example.com> / whsec_xxxx` |

## Payments (Stripe)

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET` | Optional (enables billing AND plan limits) | Stripe Checkout, plan changes, portal, signed webhooks. | Billing routes answer "not configured"; no plan limits are enforced. | No | apps/api/src/billing/stripe.ts | Stripe dashboard (use a restricted rk_ key); webhook to PUBLIC_URL/billing/stripe/webhook. | `rk_test_xxxx / whsec_xxxx` |
| `STRIPE_PRICE_STARTER / STRIPE_PRICE_GROWTH / STRIPE_PRICE_SCALE` | Conditional (with Stripe) | Stripe Price id per paid plan (monthly USD 49 / 199 / 799 shown in the app). | That plan cannot be bought (503). | No | apps/api/src/billing/stripe.ts | Stripe > Products: one Product per plan, one monthly USD Price each. | `price_xxxx` |
| `BILLING_MARKUP` | Optional | Usage on platform providers is billed at cost x (1 + markup). | 0 (billed at cost). | No | apps/api/src/billing/meter.ts | Business decision. | `0.2` |
| `BILLING_PRICE_STT_MINUTE / BILLING_PRICE_TTS_1K_CHARS / BILLING_PRICE_CALL_MINUTE / BILLING_PRICE_EMAIL` | Optional | USD unit prices for platform providers that report no cost. | Recorded but unpriced (not billed). | No | apps/api/src/billing/meter.ts | Your providers' price lists. | `0.0043` |

## Marketplace

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `MARKETPLACE_MONETIZATION` | Optional | true allows a price on listings (metadata only; no payment). | false: a priced listing is a 400. | No | apps/api/src/marketplace.ts | Choose. | `false` |

## Platform administration (Phase 19)

Production: the dashboard and the API must be on custom domains under one registrable domain (app.example.com and api.example.com). On *.vercel.app with *.onrender.com the browser refuses the SameSite=Strict session cookie and platform sign-in does not work.

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `PLATFORM_AUTH_KEY` | Required to use the platform area | Seals platform admins' authenticator (TOTP) secrets with AES-256-GCM. Separate from AI_CREDENTIALS_KEY. | Under 32 characters counts as unset: every /platform/auth route answers 503 and the CLI refuses to run. Losing it means every admin re-enrolls (platform:reset-2fa). | No | apps/api/src/platform/auth.ts; apps/api/src/platform/cli.ts | Generate: openssl rand -base64 32. | `(32+ random characters: openssl rand -base64 32)` |
| `PLATFORM_AUTH_KEY_PREVIOUS` | Optional (rotation only) | Old key during rotation; a secret that opens only with it is sealed again with the new key at that admin's next sign-in. | No rotation. Leave empty (or remove) when not rotating. | No | apps/api/src/platform/auth.ts | The previous PLATFORM_AUTH_KEY. Remove once every admin has signed in. | `(old key)` |
| `CLERK_WEBHOOK_SIGNING_SECRET` | Required for deletion sync | Verifies Clerk's webhook at PUBLIC_URL/webhooks/clerk (Svix signature, 5-minute tolerance) for organization.created, organization.updated and organization.deleted. The only path that deletes an organization's rows. | The webhook answers 503: deleted organizations keep their rows and names do not sync. | No | apps/api/src/platform/routes.ts | Clerk dashboard > Webhooks > Add endpoint > Signing secret. | `whsec_xxxxxxxx` |

## Present but unused

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `REDIS_URL` | Not used | Reserved for future workers. | Nothing. | No | (nothing reads it) | Skip in production. | `redis://localhost:6379` |

## Scripts and tests only

| Variable | Required | Purpose | If missing | Browser | Read by | How to obtain | Example |
|---|---|---|---|---|---|---|---|
| `VOICE_NUMBER / VOICE_TIMEZONE / VOICE_LANGUAGE / CALL_TO` | Script only | pnpm --filter @workforce/api try-call: places a real test call. | Script exits listing what is missing. | No | apps/api/src/try-call.ts | Your provider number / verified phone. | `+15551234567` |
| `LIVE_AI` | Test only | Runs 4 tests that call the real AI provider (costs money). | Those tests are skipped. | No | apps/api/src/live.test.ts | LIVE_AI=1 pnpm test | `1` |
| `BATCH` | Script only | Batch size of a one-off production backfill. | 5000. | No | packages/database/scripts/backfill-message-tenant.ts | - | `5000` |

## Not in the code

- No `PORT` (the API reads `API_PORT`; it binds 0.0.0.0), no `HOST`, no `NODE_ENV` checks, no JWT secret (Clerk), no storage variables (object storage is per organization in Settings > Storage).
- `REDIS_URL` is in `.env.example` but nothing reads it.

## Development example

```env
DATABASE_URL=postgresql://workforce:workforce@localhost:5432/workforce
API_PORT=4000
DASHBOARD_ORIGIN=http://localhost:3000
NEXT_PUBLIC_API_URL=http://localhost:4000
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_xxxxxxxx
CLERK_SECRET_KEY=sk_test_xxxxxxxx
OPENROUTER_API_KEY=sk-or-v1-xxxxxxxx
AI_CREDENTIALS_KEY=<openssl rand -base64 32>
# PUBLIC_URL=https://<random>.ngrok-free.app   (webhooks/calls only)
# INNGEST_DEV=1                                 (with pnpm inngest:dev)
```

## Production example (API)

```env
DATABASE_URL=postgresql://USER:PASSWORD@ep-xxxx-pooler.REGION.aws.neon.tech/DB?sslmode=require
API_PORT=10000            # Render. Railway: PORT=4000 and API_PORT=4000
DASHBOARD_ORIGIN=https://app.example.com
PUBLIC_URL=https://api.example.com
TRUST_PROXY=true
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_live_xxxxxxxx
CLERK_SECRET_KEY=sk_live_xxxxxxxx
OPENROUTER_API_KEY=sk-or-v1-xxxxxxxx
AI_CREDENTIALS_KEY=<32+ random characters from the secret store>
INNGEST_EVENT_KEY=xxxxxxxx
INNGEST_SIGNING_KEY=signkey-prod-xxxxxxxx
# optional: RESEND_*, STRIPE_*, BILLING_*, TWILIO_*/TELNYX_*, DEEPGRAM_*, ELEVENLABS_*, META_*
```

## Production example (dashboard)

```env
NEXT_PUBLIC_API_URL=https://api.example.com
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_live_xxxxxxxx
CLERK_SECRET_KEY=sk_live_xxxxxxxx
```

## Staging

Separate Clerk development instance, separate Neon project/branch, Stripe sandbox keys, Inngest branch environment and a separate `AI_CREDENTIALS_KEY`. Never run `pnpm test` against staging or production databases.
