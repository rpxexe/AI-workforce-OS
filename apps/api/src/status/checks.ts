// Phase 20: the status page's checks. One probe per monitored component, run every minute (queue schedule or timer).
import type { Prisma as PrismaTypes, prisma as Prisma } from "@workforce/database";
import { registryEntry, type Conn } from "@workforce/providers";
import type { ComponentId, DefaultProviderType } from "@workforce/shared";

export type Probe = { id: ComponentId; run: (signal: AbortSignal) => Promise<void> };
/** A provider an owner saved in App settings. */
export type SavedProvider = { type: DefaultProviderType; providerId: string; conn: Conn };
type Db = typeof Prisma;
type Log = { warn: (obj: object, msg: string) => void };

const KEEP_MS = 48 * 3600_000;
const HEARTBEAT_MAX_MS = 3 * 60_000;

/**
 * A GET to a provider. Any answer below 500 means the provider is up: a 401/403 is our key's scope (Resend "sending
 * access", scoped Deepgram or ElevenLabs keys), not an outage. 5xx, timeouts and network errors throw (status only).
 */
async function reach(fetcher: typeof fetch, url: string, headers: Record<string, string>, signal: AbortSignal, { strict = false } = {}) {
  const res = await fetcher(url, { headers, signal, redirect: "manual" });
  await res.body?.cancel();
  if (strict ? !res.ok : res.status >= 500) throw new Error(`HTTP ${res.status}`);
}

/** Saved providers with no check fit for every minute: a paid request, or a mailbox login that hosts may block. Not monitored. */
const NO_CHECK = new Set(["stt/google_stt", "stt/custom_stt", "tts/custom_tts", "email/smtp"]);

/** The provider's own connection test, judged like `reach`: only no answer, a timeout or a 5xx means it is down. */
const savedCheck = ({ type, providerId, conn }: SavedProvider) => async (signal: AbortSignal) => {
  // ElevenLabs' speech-to-text test transcribes, which costs; its voice list is free and on the same servers.
  const entry = type === "stt" && providerId === "elevenlabs" ? registryEntry("tts", providerId) : type === "embedding" ? undefined : registryEntry(type, providerId);
  try {
    await entry?.test(conn, signal);
  } catch (err) {
    const kind = (err as { kind?: string }).kind ?? "unavailable";
    if (kind === "unavailable" || kind === "timeout") throw new Error(`${providerId}: ${kind}`);
  }
};

/** Runs `query` with a server-side time limit, so a slow database cannot pile up probes holding pool connections. */
const bounded = <T>(db: Db, query: (tx: PrismaTypes.TransactionClient) => Promise<T>) =>
  db.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL statement_timeout = 4000`;
    return query(tx);
  });

/**
 * The probes for what this deployment runs. A component whose provider is not configured is left out (not monitored),
 * so the page never shows it as up or down. Every call is a cheap authenticated GET: no message is sent, nothing changes.
 * A provider saved in App settings is checked in place of .env's, as it is the one in use; phone and WhatsApp accounts
 * of .env stay in use beside saved ones of another provider.
 */
export function probesFromEnv(
  env: NodeJS.ProcessEnv,
  deps: { prisma: Db; ping: () => Promise<boolean | "off">; redis: boolean; jobs: boolean; fetch?: typeof fetch; saved?: SavedProvider[] },
): Probe[] {
  const f = deps.fetch ?? fetch;
  // The API's own address for the widget probe: PUBLIC_URL may be empty (.env.example ships it that way) or end in "/".
  const apiUrl = (env.PUBLIC_URL || `http://localhost:${env.API_PORT || 4000}`).replace(/\/+$/, "");
  const all = (...gets: (((s: AbortSignal) => Promise<void>) | false)[]) => {
    const live = gets.filter((g) => g !== false);
    return live.length ? async (s: AbortSignal) => void (await Promise.all(live.map((g) => g(s)))) : null;
  };
  const saved = deps.saved ?? [];
  const has = (type: DefaultProviderType, providerId?: string) => saved.some((s) => s.type === type && (!providerId || s.providerId === providerId));
  const ours = (type: DefaultProviderType) => saved.filter((s) => s.type === type && !NO_CHECK.has(`${type}/${s.providerId}`)).map(savedCheck);
  const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;

  const ai = all(
    ...ours("llm"),
    !has("llm") && !!env.OPENROUTER_API_KEY && ((s) => reach(f, "https://openrouter.ai/api/v1/key", { authorization: `Bearer ${env.OPENROUTER_API_KEY}` }, s)),
    !has("llm") &&
      !env.OPENROUTER_API_KEY &&
      !!env.ANTHROPIC_API_KEY &&
      ((s) => reach(f, "https://api.anthropic.com/v1/models?limit=1", { "x-api-key": env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01" }, s)),
  );
  const telephony = all(
    ...ours("telephony"),
    !has("telephony", "twilio") &&
      !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN) &&
      ((s) => reach(f, `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}.json`, { authorization: basic(env.TWILIO_ACCOUNT_SID!, env.TWILIO_AUTH_TOKEN!) }, s)),
    !has("telephony", "telnyx") && !!env.TELNYX_API_KEY && ((s) => reach(f, "https://api.telnyx.com/v2/balance", { authorization: `Bearer ${env.TELNYX_API_KEY}` }, s)),
  );
  // Voice is monitored when calls can happen at all (a telephony account); speech providers join the check when set.
  const voice =
    telephony &&
    all(
      telephony,
      ...ours("stt"),
      ...ours("tts"),
      !has("stt") && !!env.DEEPGRAM_API_KEY && ((s) => reach(f, "https://api.deepgram.com/v1/projects", { authorization: `Token ${env.DEEPGRAM_API_KEY}` }, s)),
      !has("tts") && !!env.ELEVENLABS_API_KEY && ((s) => reach(f, "https://api.elevenlabs.io/v1/user", { "xi-api-key": env.ELEVENLABS_API_KEY! }, s)),
    );
  const whatsapp = all(
    ...ours("messaging"),
    !has("messaging", "meta_whatsapp") && !!env.META_WHATSAPP_ACCESS_TOKEN && ((s) => reach(f, "https://graph.facebook.com/v21.0/me", { authorization: `Bearer ${env.META_WHATSAPP_ACCESS_TOKEN}` }, s)),
  );
  const email = all(...ours("email"), !has("email") && !!env.RESEND_API_KEY && ((s) => reach(f, "https://api.resend.com/domains", { authorization: `Bearer ${env.RESEND_API_KEY}` }, s)));

  const probes: (Probe | null)[] = [
    // The checks run inside the API process, so running at all means the API is up.
    { id: "api", run: async () => {} },
    { id: "database", run: async () => void (await bounded(deps.prisma, (tx) => tx.$queryRaw`SELECT 1`)) },
    // Only a deployment with Redis (REDIS_URL) monitors it.
    deps.redis
      ? {
          id: "redis",
          run: async () => {
            if ((await deps.ping()) !== true) throw new Error("Redis unreachable");
          },
        }
      : null,
    deps.jobs
      ? {
          id: "jobs",
          run: async () => {
            const beat = await bounded(deps.prisma, (tx) => tx.statusHeartbeat.findUnique({ where: { name: "workflow-sweep" } }));
            if (!beat || Date.now() - beat.at.getTime() > HEARTBEAT_MAX_MS) throw new Error("No recent workflow-sweep");
          },
        }
      : null,
    ai && { id: "ai", run: ai },
    voice && { id: "voice", run: voice },
    whatsapp && { id: "whatsapp", run: whatsapp },
    // Our own endpoint: anything but 2xx is a problem.
    { id: "webchat", run: (s) => reach(f, `${apiUrl}/widget.js`, {}, s, { strict: true }) },
    email && { id: "email", run: email },
  ];
  return probes.filter((p): p is Probe => !!p);
}

/**
 * Runs every probe in parallel (each failed after `timeoutMs`, even one that ignores its signal), records one
 * StatusCheck per probe, adds it to that component's UTC day, and prunes raw checks and run claims older than 48 hours.
 * Failure reasons go to the server log only: they can carry provider text or secrets.
 */
export async function runChecks(probes: Probe[], now: Date, deps: { prisma: Db; log: Log; timeoutMs?: number }): Promise<void> {
  const timeoutMs = deps.timeoutMs ?? 5000;
  const results = await Promise.all(
    probes.map(async (probe) => {
      const started = Date.now();
      const signal = AbortSignal.timeout(timeoutMs);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const ok = await Promise.race([
        probe.run(signal).then(() => true),
        new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("Timed out")), timeoutMs))),
      ]).catch((err: unknown) => {
        deps.log.warn({ component: probe.id, err: err instanceof Error ? err.message : String(err) }, "Status check failed");
        return false;
      });
      clearTimeout(timer);
      return { component: probe.id as string, ok, latencyMs: Date.now() - started };
    }),
  );
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const cutoff = new Date(now.getTime() - KEEP_MS);
  await deps.prisma.$transaction([
    deps.prisma.statusCheck.createMany({ data: results.map((r) => ({ ...r, checkedAt: now })) }),
    ...results.map((r) =>
      deps.prisma.statusDay.upsert({
        where: { component_day: { component: r.component, day } },
        create: { component: r.component, day, checks: 1, failures: r.ok ? 0 : 1, latencySum: r.latencyMs },
        update: { checks: { increment: 1 }, failures: { increment: r.ok ? 0 : 1 }, latencySum: { increment: r.latencyMs } },
      }),
    ),
    deps.prisma.statusCheck.deleteMany({ where: { checkedAt: { lt: cutoff } } }),
    deps.prisma.statusRun.deleteMany({ where: { minute: { lt: cutoff } } }),
  ]);
}

/** Claims this minute for one API process: true for the first claimant, false when another process already has it. */
export async function claimMinute(db: Db, now: Date): Promise<boolean> {
  const minute = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  try {
    await db.statusRun.create({ data: { minute } });
    return true;
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") return false; // unique violation: someone else checks this minute
    throw err;
  }
}
