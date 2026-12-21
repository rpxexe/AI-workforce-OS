import { randomUUID } from "node:crypto";
import { recordingLink } from "./voice/bridge.ts";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import {
  embeddingProviderFromEnv,
  providerFromEnv,
  type AIProvider,
  type EmbeddingProvider,
  type Route,
} from "@workforce/ai-provider";
import { resendFromEnv, testEmailSender, whatsappProvidersFromEnv, type EmailProvider, type WhatsAppProvider } from "@workforce/channels";
import { prisma } from "@workforce/database";
import { analyzeWorkspace, caseIdsFor, finishRun, queueDueEvaluations, runCase, runEvaluation, workspacesWithFailures, type EvaluationDeps } from "@workforce/evaluation-worker";
import { processDocument } from "@workforce/knowledge";
import { memoryService, type MemoryService } from "@workforce/memory";
import { sttFromEnv } from "@workforce/stt";
import { telnyxFromEnv, twilioFromEnv, type TelephonyProvider } from "@workforce/telephony";
import { openCredentials } from "@workforce/providers";
import { createToolExecutor, safeFetch, ToolError, toolRegistry, type Mailer } from "@workforce/tools";
import { ttsFromEnv } from "@workforce/tts";
import { DEFAULT_IDLE_SEC, DEFAULT_MAX_CALL_MIN, HANDOFF_TRIGGER_LABELS, addCallListRowsSchema, placeCallSchema, type ApiError, type HandoffTrigger, type HealthResponse } from "@workforce/shared";
import { createWorkflowEngine, StepError, WorkflowStartError } from "@workforce/workflows";
import Fastify from "fastify";
import { ZodError } from "zod";
import { aiRoutes, credentialsSecretFromEnv, modelRouter, previousSecretFromEnv, type Platform, type ProviderFactory } from "./ai.ts";
import { speechTestRoutes } from "./speech-test.ts";
import { voiceCloneRoutes } from "./voices.ts";
import { providerRoutes } from "./providers/routes.ts";
import { providerService } from "./providers/service.ts";
import type { Authenticate } from "./auth.ts";
import { identityFromEnv, type CustomerIdentity } from "./identity.ts";
import { channelRoutes } from "./channels/routes.ts";
import { smsRoutes } from "./channels/sms.ts";
import { channelService, whatsappProviderOf, type ChannelRow } from "./channels/service.ts";
import { whatsappSender } from "./whatsapp.ts";
import { webChatRoutes } from "./channels/webchat.ts";
import { conversationRoutes } from "./conversations.ts";
import { calendarRoutes } from "./calendar.ts";
import { calendarSync, calendarSyncRoutes, type CalendarSyncConfig } from "./calendar-sync.ts";
import { addRowsToList, callListRoutes } from "./call-lists.ts";
import { webSearch } from "./web-search.ts";
import { lookupRow, readSheet, SheetError, sheetRoutes } from "./sheets.ts";
import { demoLinkRoutes } from "./demo-links.ts";
import { callAlertRoutes, callAlertService } from "./call-alerts.ts";
import { callAuditRoutes, callAuditService } from "./call-audits.ts";
import { callAnalyticsRoutes } from "./call-analytics.ts";
import { whatsappInsightsRoutes } from "./whatsapp-insights.ts";
import { whatsappSandboxRoutes } from "./whatsapp-sandbox.ts";
import { callViewRoutes } from "./call-views.ts";
import { customerRoutes } from "./customers.ts";
import { meterConfigFromEnv, type MeterConfig } from "./billing/meter.ts";
import { billingRoutes } from "./billing/routes.ts";
import { dashboardRoutes } from "./dashboard.ts";
import { billingService } from "./billing/service.ts";
import { razorpayClient, razorpayFromEnv, type RazorpayConfig } from "./billing/razorpay.ts";
import { stripeClient, stripeFromEnv, type StripeConfig } from "./billing/stripe.ts";
import { WALLET_EMPTY, walletService } from "./billing/wallet.ts";
import { employeeRoutes } from "./employees.ts";
import { assistantRoutes } from "./assistant.ts";
import { generatorRoutes } from "./generate.ts";
import { improvementRoutes } from "./improvements.ts";
import { analyzeInsights, inboxRoutes, quietInsights } from "./inbox.ts";
import type { HandoffNotice, HeldNotice, SavedNotice } from "@workforce/agent-runtime";
import { bullmqJobs, inlineJobs, type JobDefinitions, type JobEvents, type JobName, type Jobs, type Schedule, type Steps } from "./jobs.ts";
import { knowledgeRoutes } from "./knowledge.ts";
import { deleteExpiredPlatformAuth, platformAuthRoutes, platformKeysFromEnv, type PlatformKeys } from "./platform/auth.ts";
import { platformDefaults, platformDefaultsRoutes, type PlatformMail } from "./platform/defaults.ts";
import { platformRoutes } from "./platform/routes.ts";
import { marketplaceConfigFromEnv, marketplaceRoutes, type MarketplaceConfig } from "./marketplace.ts";
import { developerRoutes } from "./public/manage.ts";
import { publicRoutes } from "./public/routes.ts";
import { webhookService } from "./public/webhooks.ts";
import { postCallService } from "./post-call.ts";
import { destinationRoutes } from "./destinations.ts";
import { callConsentRoutes } from "./call-consents.ts";
import { mcpRoutes } from "./mcp.ts";
import { memberPhoneRoutes } from "./member-phones.ts";
import { oauthRoutes } from "./oauth.ts";
import { demoCapacityFromEnv, demoRoutes, demoTimeZoneFromEnv } from "./demo.ts";
import { demoCalendarFromEnv, type DemoCalendar } from "./google-calendar.ts";
import { claimMinute, probesFromEnv, runChecks } from "./status/checks.ts";
import { statusRoutes } from "./status/routes.ts";
import { reportRoutes } from "./reports.ts";
import { employeeNames, qualityRoutes } from "./quality.ts";
import { simulationRoutes } from "./simulations.ts";
import { customerEmail, handoffEmail, handoffWhy, meetingReminderEmail } from "./email-templates.ts";
import { smsSender } from "./sms.ts";
import { toolRoutes } from "./tools.ts";
import { placeDueCallbacks } from "./callbacks.ts";
import { runCallLists } from "./call-list-sweep.ts";
import { startScheduledWorkflows } from "./workflow-schedules.ts";
import { channelSend, runBroadcasts } from "./broadcast-sweep.ts";
import { broadcastRoutes } from "./broadcasts.ts";
import { callBus, type CallBus } from "./voice/bus.ts";
import { voiceRoutes, type VoiceConfig } from "./voice/routes.ts";
import { workflowRoutes } from "./workflows.ts";
import { workspaceRoutes, type DropFiles } from "./workspaces.ts";
import { agentPresence, customerPresence, liveRoutes, type LiveBus } from "./live.ts";
import { localShared, redisShared } from "./shared.ts";

/** Advance-then-sleep rounds one workflow/run.due job runs before leaving the rest to the sweep. */
const WORKFLOW_ROUNDS = 300;
/** A conversation is evaluated automatically once it has been quiet this long. */
const EVALUATION_IDLE_MS = 10 * 60_000;
/** How often each API process looks for new webhook events and sends due deliveries (without a queue; with one, every minute). */
const WEBHOOK_TICK_MS = 5_000;

/**
 * `authenticate`, `provider`, `embedder`, `memory`, `toolFetch` and `aiTimeoutMs` exist so tests can supply identities, fake models and a fake network;
 * the server always uses identity.ts and the provider configured in .env.
 */
export async function buildApp(
  options: {
    authenticate?: Authenticate;
    /** Customer sign-in with its routes and request hook, for tests that sign in for real (with its `authenticate`). */
    identity?: CustomerIdentity;
    provider?: AIProvider;
    embedder?: EmbeddingProvider;
    memory?: (provider: AIProvider, timeoutMs: number) => MemoryService;
    /** The network tools reach; defaults to `safeFetch` (public https only). */
    toolFetch?: typeof fetch;
    /** Telephony, speech and limits; each defaults to what .env configures. */
    voice?: Partial<Omit<VoiceConfig, "providers">>;
    /** The address providers reach the API at, for webhook signatures; defaults to PUBLIC_URL. */
    publicUrl?: string;
    /** Email through Resend, and the sender the send_email tool and Message steps use; default from .env (RESEND_*). */
    email?: { resend: EmailProvider | null; from?: string };
    /** The team Google Calendar demo bookings go on (default from .env, GOOGLE_CALENDAR_*; never for test apps). */
    demoCalendar?: DemoCalendar | null;
    /** Demos per slot (default from .env, DEMO_SLOT_CAPACITY; 1 for test apps). */
    demoSlotCapacity?: number;
    /** Workspaces' own Google Calendars: the OAuth client (default from .env, GOOGLE_CALENDAR_CLIENT_ID/_SECRET) and the network; tests pass fakes. */
    googleCalendar?: { oauth?: { clientId: string; clientSecret: string } | null; fetch?: typeof fetch };
    /** WhatsApp providers; defaults to every one .env has credentials for. */
    whatsapp?: WhatsAppProvider[];
    aiTimeoutMs?: number;
    /** Seals organizations' provider keys (BYOAI); defaults to AI_CREDENTIALS_KEY. null: keys cannot be stored. */
    credentialsKey?: string | null;
    /** Builds providers from organizations' keys; tests pass fakes. */
    byoProvider?: ProviderFactory;
    /** Phase 14: the network adapters built from organizations' connections use (vendors' fixed addresses, and typed addresses); tests pass fakes. */
    providerFetch?: { vendor?: typeof fetch; user?: typeof fetch };
    /** The platform's ElevenLabs key for voice cloning; defaults to ELEVENLABS_API_KEY. */
    elevenLabsKey?: string | null;
    /**
     * Background jobs: "bullmq" (on REDIS_URL) or "inline" (in this process), or a factory tests use to capture the
     * job definitions. Defaults to BullMQ when REDIS_URL is set (never for test apps).
     */
    jobs?: "bullmq" | "inline" | ((definitions: JobDefinitions, schedules: Schedule[]) => Jobs);
    /** The live event bus behind GET /workspaces/:workspaceId/events (default: shared.ts, Redis when REDIS_URL is set); tests pass one to see what was published. */
    live?: LiveBus;
    /** Commands to and events from live calls (default: on shared.ts's broadcast); tests pass one to see what was published. */
    callBus?: CallBus;
    /** The workflow runner: how often it looks for due runs, and how often a Voice Call step checks its call. Tests that give this get a runner. */
    workflows?: { intervalMs?: number; callPollMs?: number };
    /**
     * Phase 16: Stripe (default from .env: STRIPE_*; never for test apps), whether plan limits apply (default: when Stripe
     * is configured), and the meter's markup and platform prices (default from .env: BILLING_*).
     */
    billing?: { stripe?: StripeConfig | null; razorpay?: RazorpayConfig | null; enforced?: boolean; meter?: MeterConfig };
    /** Phase 17: the network webhook deliveries use; defaults to safeFetch (public https only). Tests pass a fake receiver. */
    webhooks?: { fetch?: typeof fetch };
    /** Phase 18: whether listings may be priced; default from .env (MARKETPLACE_MONETIZATION). Reviewers are platform admins. */
    marketplace?: MarketplaceConfig;
    /** Phase 19: PLATFORM_AUTH_KEY; default from .env (none in test apps). */
    platform?: { keys: PlatformKeys | null; /** Test apps only: read the saved default providers, prices and controls (the database is shared with development). */ defaults?: boolean };
    /** false: no log. `stream`: log lines go there instead of stdout (tests read them). */
    logger?: boolean | { stream: { write: (line: string) => void } };
  } = {},
) {
  // Secrets never reach the log: credentials in bodies, keys in headers (Phase 14).
  const redact = {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      'req.headers["x-api-key"]',
      'req.headers["xi-api-key"]',
      "*.credentials",
      "*.apiKey",
      "*.password",
      "*.secret",
      "*.authToken",
      "*.accessToken",
      "*.encryptedCredentials",
      // Phase 19: platform sign-in.
      "*.currentPassword",
      "*.newPassword",
      "*.code",
      "*.recoveryCode",
      "*.recoveryCodes",
      "*.challenge",
      "*.token",
      "*.qrDataUrl",
      "*.otpauthUri",
      'req.headers["x-client-ip"]',
      'res.headers["set-cookie"]',
    ],
    censor: "[redacted]",
  };
  // Tokens that sit in the URL (platform enrollment links, workflow hook URLs, sign-in links) never reach the log either.
  const serializers = {
    req: (req: { method: string; url: string; host?: string; ip?: string }) => ({
      method: req.method,
      url: req.url.replace(/^(\/platform\/auth\/enroll\/|\/hooks\/workflows\/[^/]+\/)[^/?]+/, "$1[redacted]").replace(/^(\/api\/auth\/(?:reset-password\/)?)([^?]*)(\?.*)?$/, (_, base: string, rest: string, query?: string) => `${base}${base.endsWith("reset-password/") ? "[redacted]" : rest}${query ? "?[redacted]" : ""}`),
      host: req.host,
      remoteAddress: req.ip,
    }),
  };
  // Behind a proxy or load balancer, TRUST_PROXY makes req.ip the caller's address (API key IP allowlists, last use):
  // "true" (trust X-Forwarded-For from anyone in front) or the proxies' addresses/ranges, comma-separated. Unset: the address that connected.
  const trustProxy = process.env.TRUST_PROXY;
  const app = Fastify({
    logger: options.logger === false ? false : { redact, serializers, ...(typeof options.logger === "object" && { stream: options.logger.stream }) },
    trustProxy: !trustProxy ? false : trustProxy === "true" ? true : trustProxy.split(",").map((p) => p.trim()),
  });

  const dashboardOrigin = process.env.DASHBOARD_ORIGIN ?? "http://localhost:3000";
  await app.register(cors, {
    // The web chat widget runs on customers' websites; its routes check the origin against the channel's own list.
    delegator: (req, done) =>
      // Only the platform area sends a cookie (its session); every other route authenticates with a bearer token.
      // The public status routes are read by the landing page's badge and by anyone: any origin, no credentials.
      done(null, { origin: req.url.startsWith("/chat/") || req.url.startsWith("/widget/") ? true : req.url.startsWith("/status") ? "*" : dashboardOrigin, credentials: req.url.startsWith("/platform/"), methods: ["GET", "POST", "PUT", "PATCH", "DELETE"] }),
  });
  await app.register(websocket);

  // Email: Resend when RESEND_API_KEY is set; otherwise test mode everywhere (logged, not delivered).
  // Test apps never send real email unless they pass a provider.
  const resend = options.email ? options.email.resend : options.authenticate ? null : resendFromEnv();
  const emailFrom = options.email ? options.email.from : process.env.RESEND_FROM;
  const envMail: PlatformMail | null = resend && emailFrom ? { sender: resend, from: emailFrom, name: "resend", cost: null } : null;
  /** The platform's email now: an owner's saved default, else .env's Resend. */
  const mail = () => defaults.current.email ?? envMail;
  const publicUrl = options.publicUrl ?? (process.env.PUBLIC_URL || null);

  // What every API instance must agree on (shared.ts): through Redis when REDIS_URL is set, never for test apps.
  const shared = !options.authenticate && process.env.REDIS_URL ? redisShared(process.env.REDIS_URL, app.log) : localShared();
  const credentialsKey = options.credentialsKey !== undefined ? options.credentialsKey : credentialsSecretFromEnv();
  // What owners set in the platform area: default providers, prices, sign-ups, the AI pause. Read when used, so a change needs no restart.
  const defaults = platformDefaults({
    enabled: options.platform?.defaults ?? !options.authenticate,
    secret: credentialsKey,
    previousSecret: previousSecretFromEnv(),
    fetch: options.providerFetch?.vendor,
    userFetch: options.providerFetch?.user,
    create: options.byoProvider,
    publicUrl,
    broadcast: shared.broadcast,
    log: app.log,
  });
  await defaults.refresh();

  const identity = options.identity ?? (options.authenticate ? null : identityFromEnv({ dashboardOrigin, mail, log: app.log, signupsOpen: () => defaults.current.controls.signupsOpen }));
  const authenticate = options.authenticate ?? identity!.authenticate;

  app.setErrorHandler((err: Error & { statusCode?: number; expose?: boolean; retryAfterSec?: number }, req, reply) => {
    if (err.retryAfterSec) reply.header("retry-after", String(err.retryAfterSec));
    if (err instanceof ZodError) {
      const issues = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
      return reply.code(400).send({ error: "Validation failed", issues } satisfies ApiError);
    }
    const status = err.statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    // Only errors raised deliberately (httpError, or a 4xx) carry their message to the client.
    const shown = err.expose || status < 500 ? err.message : "Internal server error";
    // Field problems found outside Zod (provider connections checked against the registry) keep their paths.
    const issues = status === 400 ? (err as { issues?: ApiError["issues"] }).issues : undefined;
    return reply.code(status).send({ error: shown, ...(issues && { issues }) } satisfies ApiError);
  });

  await identity?.register(app);

  app.get("/health", async (_req, reply): Promise<HealthResponse> => {
    const db = await prisma.$queryRaw`SELECT 1`.then(
      () => true,
      (err: unknown) => {
        app.log.error(err, "database health check failed");
        return false;
      },
    );
    // Only the database decides the status: without Redis the API still answers (events are lost, limits let requests
    // through), so a Redis outage must not make the host restart it. The field says whether Redis is reachable.
    const redis = await shared.ping();
    if (!db) reply.code(503);
    return { status: db ? "ok" : "degraded", db, redis };
  });

  // Realtime channel for the dashboard. For now it only proves the transport: it echoes.
  app.get("/ws", { websocket: true }, (socket) => {
    socket.on("message", (data) => socket.send(data.toString()));
  });

  // Phase 16: the usage ledger, plan limits and payments. Limits apply when billing is on, else nothing is limited.
  // Razorpay means the prepaid wallet, which replaces Stripe: both at once would charge usage twice.
  const razorpayConfig = options.billing ? (options.billing.razorpay ?? null) : options.authenticate ? null : razorpayFromEnv();
  const stripeConfig = options.billing ? (options.billing.stripe ?? null) : options.authenticate ? null : stripeFromEnv();
  const stripe = stripeConfig && !razorpayConfig ? stripeClient(stripeConfig) : null;
  const envMeter = options.billing?.meter ?? meterConfigFromEnv();
  const meterConfig: MeterConfig = {
    get markup() {
      return defaults.current.prices?.markup ?? envMeter.markup;
    },
    get prices() {
      return defaults.current.prices ?? envMeter.prices;
    },
  };
  // A call minute as billed (with the markup): call-list estimates and budgets; null when no price is set.
  const minutePrice = () => (meterConfig.prices.callPerMinute === null ? null : meterConfig.prices.callPerMinute * (1 + meterConfig.markup));
  const aiPaused = () => defaults.current.controls.aiPaused;
  const wallet = razorpayConfig
    ? walletService({ razorpay: razorpayClient(razorpayConfig), usdToInr: () => meterConfig.prices.usdToInr ?? 88, tax: () => defaults.current.tax, mail, dashboardOrigin, log: app.log })
    : null;
  const billing = billingService(Object.assign(meterConfig, { enforced: options.billing?.enforced ?? (stripe !== null || wallet !== null), paused: aiPaused, wallet }), app.log);
  /** AI work nobody asks the limits about (Ask Avo, the generator, grading): refused while the wallet is empty. As with limits, a failed check lets it go on. */
  const refuseUnpaid = async (organizationId: string) => {
    if (!wallet) return null;
    try {
      return (await wallet.balance(organizationId)) > 0 ? null : WALLET_EMPTY;
    } catch (err) {
      app.log.error({ err, organizationId }, "Reading the wallet failed; allowed");
      return null;
    }
  };
  const planLimits = billing.check;
  /** A deleted organization's files in the platform's own storage. */
  const dropFiles: DropFiles = (files) =>
    void (async () => {
      for (const { storageConnectionId: id, storageKey: key } of files)
        if (id && key) await defaults.current.buckets.get(id)?.delete(key).catch((err: unknown) => app.log.error({ err, key }, "Removing a deleted organization's file failed"));
    })();
  // Phase 19: platform administration. First, so its suspension hook covers every route registered after it.
  const platformKeys = options.platform ? options.platform.keys : options.authenticate ? null : platformKeysFromEnv();
  platformAuthRoutes(app, { keys: platformKeys, dashboardOrigin });
  platformRoutes(app, authenticate, { billing, jobBackend: () => jobs.current?.backend ?? "inline", dropFiles });
  // Test apps read fresh pages; real ones cache for 30 seconds.
  statusRoutes(app, { cacheMs: options.authenticate ? 0 : 30_000 });
  billingRoutes(app, authenticate, { billing, stripe, wallet, dashboardOrigin });
  dashboardRoutes(app, authenticate, billing);
  reportRoutes(app, authenticate, billing.usdToInr);

  workspaceRoutes(app, authenticate, dropFiles);
  const employeeActions = employeeRoutes(app, authenticate, planLimits);
  customerRoutes(app, authenticate);
  callViewRoutes(app, authenticate);
  callAnalyticsRoutes(app, authenticate);
  whatsappInsightsRoutes(app, authenticate);
  calendarRoutes(app, authenticate);
  const callLists = callListRoutes(app, authenticate, { minutePrice });
  sheetRoutes(app, authenticate);
  demoLinkRoutes(app, authenticate);
  const employeeTools = toolRoutes(app, authenticate, credentialsKey);

  // Background jobs (jobs.ts). Created last, once everything their handlers use exists; `send` is bound late.
  const durable = !options.authenticate && Boolean(process.env.REDIS_URL);
  const backend = typeof options.jobs === "function" ? "custom" : (options.jobs ?? (durable ? "bullmq" : "inline"));
  const jobs: { current?: Jobs } = {};
  const send = <K extends JobName>(name: K, data: JobEvents[K]) => {
    if (!jobs.current) throw new Error("Background jobs are not set up yet");
    return jobs.current.send(name, data);
  };
  /** Whether jobs go to a queue (BullMQ) rather than run here; known only once jobs exist, hence a function. */
  const queued = () => jobs.current?.backend === "bullmq";

  // Built on first use, so a missing AI key fails a chat request and not the whole server.
  let provider = options.provider;
  let embedder = options.embedder;
  const envPlatform: Platform = {
    kind: options.provider?.name ?? (process.env.AI_PROVIDER || "openrouter"),
    get: (model) => options.provider ?? (model ? providerFromEnv({ ...process.env, AI_MODEL: model }) : (provider ??= providerFromEnv())),
  };
  /** The platform's provider: the default for organizations without a model policy, and a target policies may name. */
  const platform: Platform = {
    get kind() {
      return (defaults.current.llm ?? envPlatform).kind;
    },
    get: (model) => (defaults.current.llm ?? envPlatform).get(model),
    info: (model) => defaults.current.llm?.info?.(model),
  };
  // Workspaces' own Google Calendars (calendar-sync.ts). Google sends people back to the dashboard's Calendar page.
  // Test apps never reach Google unless they pass an OAuth client.
  const googleClient =
    options.googleCalendar?.oauth !== undefined
      ? options.googleCalendar.oauth
      : !options.authenticate && process.env.GOOGLE_CALENDAR_CLIENT_ID && process.env.GOOGLE_CALENDAR_CLIENT_SECRET
        ? { clientId: process.env.GOOGLE_CALENDAR_CLIENT_ID, clientSecret: process.env.GOOGLE_CALENDAR_CLIENT_SECRET }
        : null;
  const googleConfig: CalendarSyncConfig = {
    oauth: googleClient && { ...googleClient, redirectUri: `${dashboardOrigin.replace(/\/+$/, "")}/calendar` },
    secret: credentialsKey,
    previousSecret: previousSecretFromEnv(),
    fetch: options.googleCalendar?.fetch,
    log: app.log,
  };
  const googleSync = calendarSync(googleConfig);
  calendarSyncRoutes(app, authenticate, googleConfig, googleSync);
  // Phase 14: organizations' own provider connections, resolved per request (workflow, employee, default, platform).
  const platformVoice = {
    telephony: [twilioFromEnv(), telnyxFromEnv()].filter((p): p is TelephonyProvider => p !== null),
    stt: sttFromEnv(),
    tts: ttsFromEnv(),
    ...options.voice,
  };
  const envWhatsapp = options.whatsapp ?? whatsappProvidersFromEnv();
  /** The default first, as new numbers try it first: a saved one, else .env's. A saved account replaces .env's of the same vendor. */
  const withEnv = <T extends { name: string }>(type: "telephony" | "messaging", saved: T[], env: T[]) => {
    const rest = env.filter((e) => !saved.some((s) => s.name === e.name));
    return defaults.current.rows.some((r) => r.type === type && r.isDefault) ? [...saved, ...rest] : [...rest, ...saved];
  };
  const whatsapp = () => withEnv("messaging", defaults.current.whatsapp, envWhatsapp);
  const providers = providerService({
    secret: credentialsKey,
    previousSecret: previousSecretFromEnv(),
    platform: {
      get stt() {
        return defaults.current.stt?.provider ?? platformVoice.stt;
      },
      get tts() {
        return defaults.current.tts?.provider ?? platformVoice.tts;
      },
      get sttCost() {
        return defaults.current.stt?.costPerUnit ?? null;
      },
      get ttsCost() {
        return defaults.current.tts?.costPerUnit ?? null;
      },
      get telephony() {
        return withEnv("telephony", defaults.current.telephony, platformVoice.telephony);
      },
      get whatsapp() {
        return whatsapp();
      },
      get email() {
        return mail();
      },
      get search() {
        return defaults.current.search && { name: "tavily", ...defaults.current.search };
      },
      get storage() {
        return defaults.current.storage;
      },
      bucket: (id) => defaults.current.buckets.get(id),
    },
    fetch: options.providerFetch?.vendor,
    userFetch: options.providerFetch?.user,
    refuse: refuseUnpaid,
    log: app.log,
  });
  /** The embedder in use. With an owner's saved one, what customers' documents and searches use is recorded for billing. */
  const getEmbedder = () => {
    const saved = defaults.current.embedding;
    if (!saved) return (embedder ??= embeddingProviderFromEnv());
    const { embedder: current, costPerUnit } = saved;
    return {
      ...current,
      used: (scope: { organizationId: string; workspaceId: string }, tokens: number) =>
        void prisma.aiUsage
          .create({
            data: { organizationId: scope.organizationId, workspaceId: scope.workspaceId, providerType: "embedding", task: "knowledge", operation: "embed", requestId: randomUUID(), attempt: 1, provider: current.name, model: current.model, inputTokens: tokens, outputTokens: 0, costUsd: (tokens / 1e6) * costPerUnit, latencyMs: 0, success: true },
          })
          .catch((err: unknown) => app.log.warn({ err }, "Recording embedding usage failed")),
    };
  };
  platformDefaultsRoutes(app, {
    defaults,
    secret: credentialsKey,
    keys: platformKeys,
    env: {
      llm: envPlatform,
      stt: platformVoice.stt,
      tts: platformVoice.tts,
      telephony: platformVoice.telephony,
      whatsapp: envWhatsapp,
      email: envMail && "resend",
      embedder: () => (embedder ??= embeddingProviderFromEnv()),
      meter: envMeter,
      accounts: options.authenticate
        ? {}
        : {
            "telephony/twilio": process.env.TWILIO_ACCOUNT_SID,
            "telephony/telnyx": process.env.TELNYX_APP_ID,
            "messaging/twilio_whatsapp": process.env.TWILIO_ACCOUNT_SID,
            "messaging/telnyx_whatsapp": process.env.TELNYX_PUBLIC_KEY,
          },
    },
    embedder: getEmbedder,
    count: shared.count,
    mail,
    publicUrl,
    dashboardOrigin,
  });
  if (process.env.REDIS_URL && backend === "inline")
    app.log.warn("REDIS_URL is set but background jobs run in process: with several API instances, a customer's messages are ordered only per instance.");
  // Every model call in the API goes through the router: the tenant's policy, fallback, usage records.
  const router = modelRouter(platform, credentialsKey, app.log, options.byoProvider, shared.broadcast, refuseUnpaid);
  aiRoutes(app, authenticate, platform, credentialsKey);
  const knowledgeActions = knowledgeRoutes(app, authenticate, getEmbedder, (documentId) => send("knowledge/document.uploaded", { documentId }), providers, planLimits);
  /**
   * The send_email tool's, Message steps' and handoff emails' sender: the provider that serves the request's scope, from
   * its From address (the platform's: App settings, else RESEND_FROM). Test mode when none is configured: nothing is delivered.
   */
  const CHANNEL_LABELS: Record<string, string> = { web_chat: "Web chat", whatsapp: "WhatsApp", email: "Email", voice: "Phone call", test: "Test chat", api: "API", workflow: "Workflow" };
  /** What the handover email shows about the conversation: the customer, the channel, their last message. */
  const handoffDetails = async (conversationId: string) => {
    const c = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: {
        channel: true,
        customer: { select: { customer: { select: { externalId: true, profile: { select: { name: true } } } } } },
        messages: { where: { role: "USER" }, orderBy: { createdAt: "desc" }, take: 1, select: { content: true } },
      },
    });
    const customer = c?.customer?.customer;
    return {
      customerName: customer ? (customer.profile?.name ?? (customer.externalId.startsWith("visitor:") ? "Website visitor" : customer.externalId)) : null,
      channel: c ? (CHANNEL_LABELS[c.channel] ?? c.channel) : null,
      lastMessage: c?.messages[0]?.content ?? null,
    };
  };
  /** An email with no design of its own (an employee writing to a customer) in the customer template: organization, signature. */
  /** Who a customer email is from: the organization's name, and the employee's when there is one. */
  const senderNames = async (scope?: { organizationId: string; workspaceId?: string; employeeId?: string }) => {
    const [organization, employeeName] = await Promise.all([
      scope ? prisma.organization.findUnique({ where: { id: scope.organizationId }, select: { name: true } }) : null,
      scope?.employeeId && scope.workspaceId
        ? employeeNames({ organizationId: scope.organizationId, workspaceId: scope.workspaceId }, [scope.employeeId]).then((nameOf) => nameOf(scope.employeeId!))
        : undefined,
    ]);
    return { organizationName: organization?.name ?? "Our team", employeeName };
  };
  const customerDesign = async (subject: string, body: string, scope?: { organizationId: string; workspaceId?: string; employeeId?: string }) =>
    customerEmail({ subject, body, ...(await senderNames(scope)) });
  const mailer: Mailer = {
    async send({ to, subject, text, html, idempotencyKey }, scope) {
      const resolved = scope ? await providers.email(scope) : mail();
      if (!resolved?.from) return { messageId: idempotencyKey, testMode: true };
      const designed = html ? { text, html } : await customerDesign(subject, text, scope);
      try {
        const { providerMessageId } = await resolved.sender.send({ address: resolved.from, to, subject, text: designed.text, html: designed.html, idempotencyKey });
        return { messageId: providerMessageId, testMode: false };
      } catch (err) {
        throw new ToolError(err instanceof Error ? err.message : "The email could not be sent");
      }
    },
  };
  /**
   * Emails attendees whose meeting reminder is due (set by the calendar tool from its reminder setting). Each one is
   * claimed before sending, so two processes never send it twice; a failed send is logged, not retried.
   */
  const sendMeetingReminders = async () => {
    const now = new Date();
    const due = await prisma.calendarEvent.findMany({
      where: { reminderAt: { lte: now }, reminderSentAt: null, startsAt: { gt: now } },
      orderBy: { reminderAt: "asc" },
      take: 50,
    });
    let sent = 0;
    for (const e of due) {
      const claimed = await prisma.calendarEvent.updateMany({ where: { id: e.id, reminderSentAt: null }, data: { reminderSentAt: new Date() } });
      if (claimed.count === 0 || !e.attendeeEmail) continue;
      const scope = { organizationId: e.organizationId, workspaceId: e.workspaceId, employeeId: e.employeeId };
      try {
        const email = meetingReminderEmail({ ...e, ...(await senderNames(scope)) });
        await mailer.send({ to: e.attendeeEmail, ...email, idempotencyKey: `meeting-reminder:${e.id}` }, scope);
        sent++;
      } catch (err) {
        app.log.error({ err, eventId: e.id }, "Meeting reminder failed");
      }
    }
    return sent;
  };
  const tools = createToolExecutor(toolRegistry, {
    fetch: options.toolFetch,
    mailer,
    services: {
      startWorkflow: async (scope, workflowId, input, startedBy) => {
        try {
          return { executionId: (await engine.start(scope, workflowId, input, startedBy)).id };
        } catch (err) {
          throw err instanceof WorkflowStartError ? new ToolError(err.message) : err;
        }
      },
      sendWhatsApp: (scope, message) => whatsappSender(channels.send)(scope, message),
      sendSms: smsSender((name, connectionId) => providers.telephony(name, connectionId), app.log),
      syncCrm: providers.crm,
      calendar: googleSync,
      webSearch: webSearch({ keyFor: providers.searchKey, fetch: options.providerFetch?.vendor }),
      sheetLookup: async (_scope, q) => {
        if (!credentialsKey) throw new ToolError("Sheet lookups are not set up on this server");
        let url: string | undefined;
        try {
          url = openCredentials(q.sheet, { current: credentialsKey, previous: previousSecretFromEnv() }).credentials.url;
        } catch {
          throw new ToolError("The sheet link could not be opened: save the tool again with the link");
        }
        try {
          return { row: lookupRow(await readSheet(url ?? "", options.toolFetch), q.column, q.value) };
        } catch (err) {
          if (err instanceof SheetError) throw new ToolError(err.message);
          throw err;
        }
      },
    },
    onError: (err, tool) => app.log.error({ err, tool }, "Tool failed unexpectedly"),
    planLimits,
  });
  // Live notifications for people in the dashboard (live.ts), and who answers each conversation in the widget.
  const live = options.live ?? shared.live;
  const presence = agentPresence(shared.broadcast);
  const visitors = customerPresence(live, shared.broadcast);
  liveRoutes(app, authenticate, live);

  /** Tells the dashboard, emails the escalation contact (test mode without Resend: logged only) and schedules the reminder. */
  const onHandoff = (n: HandoffNotice) => {
    app.log.info({ conversationId: n.conversationId, trigger: n.trigger }, "Conversation handed to people");
    live.publish(n.workspaceId, {
      type: "handoff",
      conversationId: n.conversationId,
      employeeName: n.employeeName,
      reason: `${HANDOFF_TRIGGER_LABELS[n.trigger]}. ${n.reason}`,
      reminder: false,
      waitingMinutes: 0,
    });
    if (n.reminderMinutes > 0)
      send("handoff/reminder.due", {
        handoffId: n.handoffId,
        organizationId: n.organizationId,
        workspaceId: n.workspaceId,
        employeeId: n.employeeId,
        employeeName: n.employeeName,
        conversationId: n.conversationId,
        contactEmail: n.contactEmail,
        minutes: n.reminderMinutes,
        dueAt: new Date(Date.now() + n.reminderMinutes * 60_000).toISOString(),
      }).catch((err: unknown) => app.log.error({ err, conversationId: n.conversationId }, "Handoff reminder could not be scheduled"));
    if (!n.contactEmail) return;
    // A job, so a provider outage is retried instead of losing the email.
    send("handoff/email.send", { handoffId: n.handoffId, employeeName: n.employeeName, contactEmail: n.contactEmail }).catch((err: unknown) =>
      app.log.error({ err, conversationId: n.conversationId }, "Handoff email could not be queued"),
    );
  };
  const learn = options.memory ?? memoryService;
  const timeoutMs = options.aiTimeoutMs ?? Number(process.env.AI_TIMEOUT_MS || 60_000);
  const ai = {
    provider: (route: Route) => router.provider(route),
    embedder: getEmbedder,
    // Extraction runs on the tenant's "memory" model. With a queue, learning from an exchange is a job
    // (memory/exchange.saved) that loads it by id.
    memory: ({ organizationId, workspaceId }: { organizationId: string; workspaceId: string }): MemoryService => {
      const service = learn(router.provider({ organizationId, workspaceId, task: "memory" }), timeoutMs);
      return {
        ...service,
        remember: async (scope) => {
          if (!queued() || !scope.replyId) return service.remember(scope);
          const { organizationId, workspaceId, customerId, conversationId, replyId } = scope;
          await send("memory/exchange.saved", { organizationId, workspaceId, customerId, conversationId, replyId });
          return [];
        },
      };
    },
    tools,
    timeoutMs,
    onHandoff,
    /** A customer wrote while people have the conversation: tell the dashboard (the assignee gets an alert). */
    onHeld: (n: HeldNotice) =>
      live.publish(n.workspaceId, { type: "customer_message", conversationId: n.conversationId, assignedTo: n.assignedTo, preview: n.message.slice(0, 140) }),
    /** Anything saved to a conversation (customer, AI, a finished call): open inboxes fetch it. */
    onSaved: (n: SavedNotice) => live.publish(n.workspaceId, { type: "conversation_updated", conversationId: n.conversationId }),
    planLimits,
  };
  conversationRoutes(app, authenticate, ai);
  const generator = generatorRoutes(app, authenticate, ai, shared.count);
  assistantRoutes(app, authenticate, ai, shared.count);
  speechTestRoutes(app, authenticate, providers, shared.count);
  voiceCloneRoutes(app, authenticate, { providers, planLimits, platformKey: options.elevenLabsKey !== undefined ? options.elevenLabsKey : process.env.ELEVENLABS_API_KEY || null, fetch: options.providerFetch?.vendor });
  const voiceConfig: VoiceConfig = {
    publicUrl: process.env.PUBLIC_URL || null,
    // Signs media stream tokens; organizations' own phone accounts need no platform account, so the credentials key will do.
    secret: process.env.TWILIO_AUTH_TOKEN || process.env.TELNYX_API_KEY || credentialsKey,
    credentialsKey,
    limits: { idleMs: DEFAULT_IDLE_SEC * 1000, maxCallMs: DEFAULT_MAX_CALL_MIN * 60_000, replyWaitMs: Number(process.env.VOICE_REPLY_WAIT_MS) || 8000 },
    ...platformVoice,
    get telephony() {
      return providers.platform.telephony;
    },
    providers,
  };
  const voice = voiceRoutes(app, authenticate, voiceConfig, ai, options.callBus ?? callBus(shared.broadcast));
  // While AI answers are paused these wait instead of running into refusals, which would use up tries.
  const placeCallbacks = async () => (aiPaused() ? undefined : placeDueCallbacks(voice.placeCall, app.log));
  const dialCallLists = async () => (aiPaused() ? { placed: 0 } : runCallLists(voice.placeCall, app.log, { minutePriceUsd: minutePrice() }));

  // Messaging channels: WhatsApp, web chat and email, all answered through the same runtime.
  const whatsappFor = (channel: ChannelRow) => {
    const connectionId = (channel.config as { connectionId?: string }).connectionId ?? null;
    const name = whatsappProviderOf(channel);
    const base = (options.publicUrl ?? process.env.PUBLIC_URL)?.replace(/\/+$/, "");
    return providers.whatsapp(name, connectionId, base && connectionId ? `${base}/channels/whatsapp/${name}/c/${connectionId}/webhook` : undefined);
  };
  const channels = channelService({
    ai,
    stt: (scope) => providers.stt(scope, "chat"),
    whatsapp: whatsappFor,
    email: async (scope) => (await providers.email(scope, "chat"))?.sender ?? testEmailSender,
    telephony: (name, connectionId) => providers.telephony(name, connectionId),
    log: app.log,
    enqueue: (job) => send("channel/message.received", job),
  });
  // WhatsApp broadcasts: routes, and the minute sweep that sends them through the channel service.
  const broadcasts = broadcastRoutes(app, authenticate, {
    whatsapp: whatsappFor,
    get markup() {
      return meterConfig.markup;
    },
    get flatPrice() {
      return meterConfig.prices.whatsappTemplatePerSend ?? null;
    },
  });
  const sendBroadcasts = async () => aiPaused() ? undefined : runBroadcasts(channelSend(channels, (scope, phone) => ai.memory(scope).identify(scope, phone)), app.log, { planLimits });
  channelRoutes(app, authenticate, {
    service: channels,
    whatsapp,
    receivers: () => [...defaults.current.receivers, ...(resend ? [resend] : [])],
    emailProvider: () => mail()?.name ?? (resend ? "resend" : null),
    publicUrl,
    providers,
    secret: credentialsKey });
  whatsappSandboxRoutes(app, authenticate);
  smsRoutes(app, { service: channels, providers, publicUrl });
  providerRoutes(app, authenticate, {
    service: providers,
    secret: credentialsKey,
    platform: () => ({ ...providers.platform, llm: platform.kind }),
    publicUrl,
    count: shared.count,
  });
  webChatRoutes(app, channels, presence, visitors, voice.webCall);
  const inbox = inboxRoutes(app, authenticate, ai, channels, { live, presence, visitors });
  qualityRoutes(app, authenticate, send);
  improvementRoutes(app, authenticate, send);
  simulationRoutes(app, authenticate, ai, send, shared.count);
  const evaluation: EvaluationDeps = {
    provider: ai.provider,
    embedder: getEmbedder,
    timeoutMs: ai.timeoutMs,
    toolSpecs: (granted) => toolRegistry.specs(granted.map((t) => t.tool), Object.fromEntries(granted.map((t) => [t.tool, t.config]))),
    validateTool: (name, input) => {
      const parsed = toolRegistry.get(name)?.input.safeParse(input);
      return !parsed || parsed.success ? null : parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
    },
  };

  const engine = createWorkflowEngine(
    {
    ...ai,
    refuse: refuseUnpaid,
    fetch: options.toolFetch ?? safeFetch,
    async placeCall({ employeeId, to, greeting, idempotencyKey, ...tenant }) {
      const body = placeCallSchema.safeParse({ to, greeting });
      if (!body.success) throw new StepError(`Cannot call "${to}": ${body.error.issues[0]?.message}`);
      try {
        const call = await voice.placeCall({ ...tenant, createdBy: null, idempotencyKey }, employeeId, body.data);
        return { callId: call.id };
      } catch (err) {
        // httpError messages (not configured, not published, provider refused) are meant to be shown.
        const shown = (err as { expose?: boolean }).expose && err instanceof Error;
        throw new StepError(shown ? err.message : "The call could not be placed");
      }
    },
    async addToCallList(scope, callListId, row) {
      const body = addCallListRowsSchema.safeParse({ rows: [row] });
      if (!body.success) throw new StepError(`Cannot add "${row.phone}": ${body.error.issues[0]?.message}`);
      try {
        return await addRowsToList(scope, callListId, body.data);
      } catch (err) {
        const shown = (err as { expose?: boolean }).expose && err instanceof Error;
        throw new StepError(shown ? err.message : "The contact could not be added");
      }
    },
    mailer,
    crm: providers.crm,
    callPollMs: options.workflows?.callPollMs ?? 15_000,
    onError: (err, context) => app.log.error({ err }, `${context} failed`),
    },
    {
      // With a queue, a run that becomes due is a workflow/run.due job at once.
      onDue: (executionId) =>
        void (queued() && send("workflow/run.due", { executionId }).catch((err: unknown) => app.log.error({ err, executionId }, "Queueing a workflow run failed"))),
    },
  );
  const workflows = workflowRoutes(app, authenticate, engine, process.env.PUBLIC_URL || null);

  // The public Book a demo page: no account; the team address, hours zone and calendar come from .env (never in test apps).
  demoRoutes(app, { count: shared.count, mailer, calendar: options.demoCalendar !== undefined ? options.demoCalendar : options.authenticate ? null : demoCalendarFromEnv(), timeZone: demoTimeZoneFromEnv(), workEmailOnly: !options.authenticate && process.env.DEMO_REQUIRE_WORK_EMAIL === "true", notifyEmail: options.authenticate ? null : process.env.DEMO_NOTIFY_EMAIL || null, dashboardOrigin, capacity: options.demoSlotCapacity ?? (options.authenticate ? 1 : demoCapacityFromEnv()), log: app.log });
  const linkOf = (callId: string) => (voiceConfig.publicUrl && voiceConfig.secret ? recordingLink(voiceConfig.publicUrl, voiceConfig.secret, callId) : null);
  // Phase 17: what the dashboard manages for the public API: keys and webhook endpoints.
  const webhooks = webhookService({
    secret: credentialsKey,
    previousSecret: previousSecretFromEnv(),
    fetch: options.webhooks?.fetch ?? safeFetch,
    log: app.log,
    recordingLink: linkOf,
  });
  developerRoutes(app, authenticate, { secret: credentialsKey, webhooks });

  // Phase B: post-call analysis, deliveries and call-ended workflows (post-call.ts).
  const postCall = postCallService({
    provider: ai.provider,
    timeoutMs,
    mailer,
    sendSms: smsSender((name, connectionId) => providers.telephony(name, connectionId), app.log),
    sendWhatsApp: (scope, message) => whatsappSender(channels.send)(scope, message),
    crm: (scope, record, connectionId) => providers.crm(scope, record, connectionId),
    startWorkflow: (scope, workflowId, input, startedBy) => engine.start(scope, workflowId, input, startedBy),
    fetch: options.webhooks?.fetch ?? safeFetch,
    secret: credentialsKey,
    previousSecret: previousSecretFromEnv(),
    recordingLink: linkOf,
    log: app.log,
  });
  const destinations = destinationRoutes(app, authenticate, { secret: credentialsKey, postCall });
  // Phase 17: the public API (/v1, API keys).
  publicRoutes(app, {
    ai,
    engine,
    employees: employeeActions,
    knowledge: knowledgeActions,
    count: shared.count,
    calls: { bridge: voice.placeBridgeCall, place: voice.placeCall, recordingLink: linkOf, deleteRecording: voice.deleteRecording },
    generator,
    workflows,
    broadcasts,
    callLists,
    destinations,
    employeeTools,
    inbox,
    webhooks: { secret: credentialsKey, sendTest: webhooks.sendTest },
  });
  // Phase G2: the hosted MCP server over /v1, and how AI tools sign in to it.
  const apiUrl = voiceConfig.publicUrl?.replace(/\/+$/, "") || null;
  mcpRoutes(app, { count: shared.count, publicUrl: apiUrl });
  oauthRoutes(app, authenticate, { secret: credentialsKey, publicUrl: apiUrl, dashboardOrigin, count: shared.count });
  callConsentRoutes(app, authenticate);
  memberPhoneRoutes(app, authenticate);
  const callAlerts = callAlertService({ mailer, fetch: options.webhooks?.fetch ?? safeFetch, secret: credentialsKey, previousSecret: previousSecretFromEnv(), log: app.log });
  callAlertRoutes(app, authenticate, { secret: credentialsKey, service: callAlerts });
  const callAudits = callAuditService({
    queue: send,
    provider: ai.provider,
    stt: (scope) => providers.stt(scope, "audit"),
    fetch: options.webhooks?.fetch ?? safeFetch,
    timeoutMs,
    log: app.log,
  });
  callAuditRoutes(app, authenticate, { queue: send });
  const postCallTick = (rounds = 1) => postCall.tick((callId) => send("call/ended", { callId }), null, rounds);

  // Phase 18: the AI Employee Marketplace.
  marketplaceRoutes(app, authenticate, { employees: employeeActions, config: options.marketplace ?? marketplaceConfigFromEnv(), wallet, usdToInr: () => meterConfig.prices.usdToInr ?? 88 });

  const definitions: JobDefinitions = {
    "knowledge/document.uploaded": {
      retries: 0, // processDocument records FAILED itself; reprocessing is a person's choice
      handler: ({ documentId }) =>
        processDocument(
          documentId,
          getEmbedder(),
          (err) => app.log.error({ err, documentId }, "Document processing failed"),
          async (doc) => new Uint8Array(await (await providers.storageById(doc.organizationId, doc.storageConnectionId)).get(doc.storageKey)),
        ),
    },
    "memory/exchange.saved": {
      retries: 1, // each try is a model call
      async handler({ replyId, ...scope }) {
        const reply = await prisma.conversationMessage.findFirst({
          where: { id: replyId, role: "ASSISTANT", conversation: { id: scope.conversationId, organizationId: scope.organizationId, workspaceId: scope.workspaceId } },
        });
        const question =
          reply &&
          (await prisma.conversationMessage.findFirst({
            where: { conversationId: scope.conversationId, role: "USER", createdAt: { lt: reply.createdAt } },
            orderBy: { createdAt: "desc" },
          }));
        if (!reply || !question) return;
        await ai.memory(scope).remember({ ...scope, customerMessage: question.content, reply: reply.content });
      },
    },
    "channel/message.received": {
      orderedBy: "queueKey",
      retries: 1, // only a message still RECEIVED is answered, so a retry after a crash does not answer twice
      handler: ({ messageId }) => channels.answerRecorded(messageId),
    },
    "handoff/email.send": {
      retries: 3,
      async handler(e, step) {
        await step.run("email", async () => {
          const h = await prisma.handoff.findUnique({ where: { id: e.handoffId } });
          if (!h) return null; // the conversation was deleted meanwhile
          const email = {
            to: e.contactEmail,
            ...handoffEmail({
              employeeName: e.employeeName,
              why: handoffWhy(HANDOFF_TRIGGER_LABELS[h.trigger as HandoffTrigger] ?? h.trigger, h.reason),
              inboxUrl: `${dashboardOrigin}/conversations/${h.conversationId}`,
              ...(await handoffDetails(h.conversationId)),
            }),
            // The provider sends once per key, so a retry after a send that did go through does not repeat it.
            idempotencyKey: `handoff:${h.id}`,
          };
          const { testMode } = await mailer.send(email, { organizationId: h.organizationId, workspaceId: h.workspaceId, employeeId: h.employeeId });
          if (testMode) app.log.info({ to: email.to, subject: email.subject }, "Handoff email (test mode, not sent)");
          return { testMode: testMode ?? false };
        });
      },
    },
    "handoff/reminder.due": {
      retries: 1,
      async handler(r, step) {
        await step.sleepUntil("wait", r.dueAt);
        const waiting = await step.run("check", async () => {
          const handoff = await prisma.handoff.findUnique({ where: { id: r.handoffId }, select: { acceptedAt: true, endedAt: true } });
          return Boolean(handoff && !handoff.acceptedAt && !handoff.endedAt);
        });
        if (!waiting) return;
        live.publish(r.workspaceId, {
          type: "handoff",
          conversationId: r.conversationId,
          employeeName: r.employeeName,
          reason: `Nobody has taken it for ${r.minutes} minutes`,
          reminder: true,
          waitingMinutes: r.minutes,
        });
        if (!r.contactEmail) return;
        const contact = r.contactEmail;
        await step.run("email", async () =>
          mailer.send(
            {
              to: contact,
              ...handoffEmail({
                employeeName: r.employeeName,
                why: `It was handed to your team ${r.minutes} minutes ago and nobody has taken it yet.`,
                inboxUrl: `${dashboardOrigin}/conversations/${r.conversationId}`,
                waitingMinutes: r.minutes,
                ...(await handoffDetails(r.conversationId)),
              }),
              idempotencyKey: `handoff-reminder:${r.handoffId}`,
            },
            { organizationId: r.organizationId, workspaceId: r.workspaceId, employeeId: r.employeeId },
          ),
        );
      },
    },
    "workflow/run.due": {
      retries: 2, // a run is claimed in Postgres, so a retried or duplicate job never runs a step twice
      async handler({ executionId }, step) {
        // Each round advances the run until it waits; a timer wait sleeps in the queue, not in a process.
        for (let round = 0; round < WORKFLOW_ROUNDS; round++) {
          const next = await step.run(`advance-${round}`, () => engine.runOne(executionId));
          if (!next) return;
          await step.sleepUntil(`wait-${round}`, next);
        }
        // Longer runs (many Voice Call checks) are picked up again by the sweep.
      },
    },
    "evaluation/requested": {
      retries: 0, // the evaluation is claimed (PENDING -> RUNNING) and records its own failure; re-running is a person's choice
      handler: ({ evaluationId }) => runEvaluation(evaluationId, evaluation),
    },
    "evaluation/dataset.run": {
      retries: 0, // replays spend money; cases already graded are skipped if a step runs again
      async handler({ runId }, step) {
        const cases = await step.run("cases", () => caseIdsFor(runId));
        try {
          for (const caseId of cases) await step.run(`case-${caseId}`, () => runCase(runId, caseId, evaluation));
          await step.run("finish", () => finishRun(runId));
        } catch (err) {
          await prisma.evalRun.update({ where: { id: runId }, data: { status: "FAILED", error: err instanceof Error ? err.message.slice(0, 500) : "The run failed", completedAt: new Date() } });
          throw err;
        }
      },
    },
    "insights/analyze": {
      retries: 1, // no model call; the upsert makes a retry harmless
      // One at a time per workspace, so a sweep of 500 does not take every database connection at once.
      orderedBy: "workspaceId",
      handler: ({ conversationId, ...scope }) => analyzeInsights(scope, [conversationId]),
    },
    "call/ended": {
      retries: 1, // a model call; analysis, deliveries and workflows each happen once per call however often it runs
      handler: ({ callId }) => postCall.handle(callId),
    },
    "call-audit/run": {
      retries: 0, // claimed once (pending to transcribing); a failure is recorded on the audit for people to see
      handler: ({ auditId }) => callAudits.run(auditId),
    },
    "improvement/analyze": {
      retries: 0, // spends model calls; patterns not written are found again by the next analysis
      handler: (scope) =>
        analyzeWorkspace(scope, {
          provider: ai.provider,
          timeoutMs: ai.timeoutMs,
          onError: (err, pattern) => app.log.error({ err, pattern }, "Proposing an improvement failed"),
        }),
    },
  };
  /** Looks for failure patterns in every workspace that had failures lately; the daily improvement-analysis schedule (queue only). */
  const analyzeAll = async (step: Pick<Steps, "run">) => {
    const scopes = await step.run("find-workspaces", () => workspacesWithFailures());
    await Promise.all(scopes.map((scope) => send("improvement/analyze", scope)));
    return scopes.length;
  };
  // The usage meter over every organization (3 days back, idempotent), then expired platform sessions, challenges and links.
  const meterAll = async () => {
    await billing.meter(null, new Date(Date.now() - 3 * 86_400_000));
    await wallet?.sweep();
    await deleteExpiredPlatformAuth();
  };
  /** Queues evaluations of conversations that went quiet; the evaluation-sweep schedule, or a timer without a queue. */
  const sweepEvaluations = async (step: Pick<Steps, "run">) => {
    const ids = await step.run("queue-evaluations", () => queueDueEvaluations({ idleMs: EVALUATION_IDLE_MS }));
    await Promise.all(ids.map((evaluationId) => send("evaluation/requested", { evaluationId })));
    return ids.length;
  };
  /** Queues insights/analyze for conversations that went quiet with a missing or stale insight; the insights-sweep schedule, or a timer without a queue. */
  const sweepInsights = async (step: Pick<Steps, "run">) => {
    const rows = await step.run("find-conversations", () => quietInsights({ idleMs: EVALUATION_IDLE_MS }));
    await Promise.all(rows.map((row) => send("insights/analyze", row)));
    return rows.length;
  };
  /** One round of status checks, by whichever API process claims this minute first (queue schedule or timer). */
  const statusTick = async () => {
    const now = new Date();
    if (!(await claimMinute(prisma, now))) return false;
    const probes = probesFromEnv(process.env, {
      prisma,
      ping: () => shared.ping(),
      redis: !!process.env.REDIS_URL,
      jobs: queued(),
      saved: defaults.saved(),
    });
    await runChecks(probes, now, { prisma, log: app.log });
    return true;
  };
  const schedules: Schedule[] = [
    {
      id: "workflow-sweep",
      cron: "* * * * *",
      // Catches what no event announced: a lost send, a paused workflow resumed, a runner that died mid-step.
      async handler(step) {
        const ids = await step.run("find-due-runs", () => engine.dueRuns(100));
        await Promise.all(ids.map((executionId) => send("workflow/run.due", { executionId })));
        // The status page's "Background jobs" component reads this: no beat for 3 minutes means schedules stopped.
        await step.run("heartbeat", () =>
          prisma.statusHeartbeat.upsert({ where: { name: "workflow-sweep" }, create: { name: "workflow-sweep", at: new Date() }, update: { at: new Date() } }),
        );
        return ids.length;
      },
    },
    // Workflows on a schedule: each due run started once (a fixed run id per due time).
    { id: "workflow-schedules", cron: "* * * * *", handler: (step) => step.run("start", () => startScheduledWorkflows(engine, app.log)) },
    { id: "evaluation-sweep", cron: "*/5 * * * *", handler: sweepEvaluations },
    { id: "insights-sweep", cron: "*/5 * * * *", handler: sweepInsights },
    { id: "improvement-analysis", cron: "0 6 * * *", handler: analyzeAll },
    // The usage meter over every organization: catches what no limit check or billing page metered (3 days back, idempotent).
    { id: "usage-meter", cron: "*/5 * * * *", handler: (step) => step.run("meter", () => meterAll()) },
    // Webhooks with a queue: new events and due deliveries every minute (up to 20 rounds of 25), instead of each process's timer.
    { id: "webhook-sweep", cron: "* * * * *", handler: (step) => step.run("webhooks", () => webhooks.tick(null, 20)) },
    // Phase B: ended calls to call/ended, and due post-call deliveries (up to 20 rounds of 25).
    { id: "post-call-sweep", cron: "* * * * *", handler: (step) => step.run("post-call", () => postCallTick(20)) },
    // Phase D: call alerts past their threshold (each claimed, so several processes are safe).
    { id: "call-alerts", cron: "*/5 * * * *", handler: (step) => step.run("check", () => callAlerts.check()) },
    // The public status page: one round of checks a minute.
    { id: "status-check", cron: "* * * * *", handler: (step) => step.run("status", statusTick) },
    // Meeting reminders to attendees, a minute after they fall due at most.
    { id: "meeting-reminders", cron: "* * * * *", handler: (step) => step.run("send", sendMeetingReminders) },
    // Calls the customer asked for with schedule_callback, when they fall due (claimed per callback).
    { id: "callback-sweep", cron: "* * * * *", handler: (step) => step.run("place", placeCallbacks) },
    // Call lists: settles finished rows and dials the next ones (claimed per row).
    { id: "call-list-sweep", cron: "* * * * *", handler: (step) => step.run("dial", dialCallLists) },
    // WhatsApp broadcasts: the next recipients within each number's tier (claimed per number).
    { id: "broadcast-sweep", cron: "* * * * *", handler: (step) => step.run("send", sendBroadcasts) },
    // Knowledge: vectors for a newly chosen embedding model, which becomes the default when none is missing.
    { id: "embedding-sweep", cron: "* * * * *", handler: (step) => step.run("embed", () => defaults.prepareEmbeddings(getEmbedder)) },
  ];
  jobs.current =
    typeof options.jobs === "function"
      ? options.jobs(definitions, schedules)
      : backend === "bullmq"
        ? bullmqJobs({ url: process.env.REDIS_URL ?? "redis://localhost:6379", definitions, schedules, log: app.log })
        : inlineJobs(definitions, app.log);

  // Without a queue, workflows run on the in-process runner (see DECISIONS.md). Tests run it only when
  // they ask for it, so test files running side by side never run each other's workflows.
  const runner = !queued() && (!options.authenticate || options.workflows !== undefined);
  const stopRunner = runner ? engine.startRunner(options.workflows?.intervalMs ?? 1000) : async () => {};
  // Likewise the evaluation sweep: every 5 minutes in process, as the queue's schedule would. Never in test apps:
  // they share the database with development (tests call queueDueEvaluations for their own organization).
  const sweeping = !queued() && !options.authenticate;
  let sweep: Promise<unknown> = Promise.resolve();
  const timer = sweeping
    ? setInterval(() => {
        sweep = sweep
          .then(() => sweepEvaluations({ run: (_id, fn) => fn() }))
          .catch((err: unknown) => app.log.error({ err }, "Evaluation sweep failed"))
          .then(() => sweepInsights({ run: (_id, fn) => fn() }))
          .catch((err: unknown) => app.log.error({ err }, "Insights sweep failed"))
          .then(meterAll)
          .catch((err: unknown) => app.log.error({ err }, "Usage meter failed"))
          .then(() => callAlerts.check())
          .catch((err: unknown) => app.log.error({ err }, "Call alerts failed"));
      }, 5 * 60_000)
    : undefined;
  // Meeting reminders without a queue: every minute in process (claimed per meeting, so several processes are safe).
  const reminderTimer = sweeping
    ? setInterval(() => {
        void sendMeetingReminders().catch((err: unknown) => app.log.error({ err }, "Meeting reminders failed"));
        void placeCallbacks().catch((err: unknown) => app.log.error({ err }, "Callback sweep failed"));
        void dialCallLists().catch((err: unknown) => app.log.error({ err }, "Call list sweep failed"));
        void defaults.prepareEmbeddings(getEmbedder);
        void sendBroadcasts().catch((err: unknown) => app.log.error({ err }, "Broadcast sweep failed"));
        void startScheduledWorkflows(engine, app.log).catch((err: unknown) => app.log.error({ err }, "Workflow schedules failed"));
      }, 60_000)
    : undefined;

  // Webhooks without a queue: every API process scans for events and sends due deliveries; both are claimed or deduplicated
  // in Postgres, so processes never send an event twice. Never in test apps (tests run their own service for their organization).
  let webhookRound: Promise<unknown> = Promise.resolve();
  const webhookTimer = options.authenticate || queued()
    ? undefined
    : setInterval(() => {
        webhookRound = webhookRound
          .then(() => webhooks.tick())
          .catch((err: unknown) => app.log.error({ err }, "Webhook round failed"))
          .then(() => postCallTick())
          .catch((err: unknown) => app.log.error({ err }, "Post-call round failed"));
      }, WEBHOOK_TICK_MS);

  // Status checks: every process ticks each minute, with the queue too, so the page (and its "Background jobs" check) keeps
  // working when the queue stops. claimMinute lets only one process check each minute, the schedule included.
  let statusRound: Promise<unknown> = Promise.resolve();
  const statusTimer = options.authenticate
    ? undefined
    : setInterval(() => {
        statusRound = statusRound.then(statusTick).catch((err: unknown) => app.log.error({ err }, "Status checks failed"));
      }, 60_000);

  app.addHook("onClose", async () => {
    clearInterval(timer);
    clearInterval(reminderTimer);
    clearInterval(webhookTimer);
    clearInterval(statusTimer);
    await statusRound;
    await webhookRound;
    await sweep;
    await jobs.current?.close?.();
    await stopRunner();
    defaults.close();
    await shared.close();
    await prisma.$disconnect();
  });
  return app;
}
