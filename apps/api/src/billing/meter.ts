// The usage meter: copies billable facts from the rows that record them into the usage ledger (UsageEvent).
//
//   AiUsage (LLM, STT, TTS, email, telephony attempts) -> provider        cost, and the amount billed
//   Conversation (not regression replays)              -> conversation
//   ChannelMessage, SMS, SENT                           -> provider        priced per send on the platform's numbers
//   ChannelMessage, WhatsApp template, sent             -> provider        whatsapp_template, per country, platform numbers only
//   ConversationMessage, ASSISTANT                      -> message
//   Call with its duration, settled 10 minutes          -> voice_minutes   priced per minute on the platform's lines
//   ToolExecution that ran (succeeded or failed)        -> tool_call       a fee when it succeeded
//   WorkflowExecution                                   -> workflow_run    a fee
//   WhatsApp through Twilio or Telnyx, each message     -> provider        whatsapp_carrier, what they take on top of Meta
//   Files in our storage or database, once a UTC day    -> provider        a 30th of the price of a GB for a month
//
// Each ledger id is "<sourceType>:<sourceId>" and every insert is ON CONFLICT DO NOTHING, so metering the same
// rows again (a retry, the sweep after a limit check, two API processes) never counts anything twice. Rows are
// never updated: what was billed stays explained by the row it came from.
import { Prisma, prisma } from "@workforce/database";
import { estimateBroadcast, EVALUATION_CHANNEL, TEMPLATE_CATEGORIES, type TemplateCategory } from "@workforce/shared";

/** USD unit prices for the platform's own providers when they report no cost; null: unknown (not billed). */
export type UnitPrices = { sttPerMinute: number | null; ttsPer1kChars: number | null; callPerMinute: number | null; /** Browser calls (provider "web"); unset: free. */ webCallPerMinute?: number; /** Human bridge minutes (no AI); unset: callPerMinute. */ bridgePerMinute?: number | null; emailPerSend: number | null; smsPerSend: number | null; /** Flat USD per WhatsApp template send; unset or null: Meta's table price by country. */ whatsappTemplatePerSend?: number | null; /** Platform fees on the customer's own accounts, charged without the markup; unset: none. */ ownCallPerMinute?: number; ownMessage?: number; /** Platform fees, charged without the markup; unset: none. */ toolCall?: number; workflowRun?: number; /** The fee of Twilio or Telnyx per WhatsApp message; unset: none. */ whatsappCarrierPerMessage?: number; /** Files kept in the database; unset: free. */ databaseGbMonth?: number; /** Rupees the wallet pays for a dollar of usage. */ usdToInr?: number };
export type MeterConfig = { markup: number; prices: UnitPrices };

// A call's duration can still change right after it ends (the provider's billed length replaces our estimate).
const CALL_SETTLE_MS = 10 * 60_000;

/** Meters everything recorded since `since`, for one organization or (null) all of them. Returns the rows added. */
export async function meter(organizationId: string | null, since: Date, { markup, prices }: MeterConfig) {
  const org = (column: Prisma.Sql) => (organizationId ? Prisma.sql`AND ${column} = ${organizationId}` : Prisma.empty);
  const multiplier = 1 + markup;
  const webCallPerMinute = prices.webCallPerMinute ?? 0;
  const bridgePerMinute = prices.bridgePerMinute ?? prices.callPerMinute;
  // Per call: browser calls, bridge calls (unless the AI answered as the fallback: then AI minutes), other calls.
  const callPrice = Prisma.sql`(CASE WHEN c.provider = 'web' THEN ${webCallPerMinute}::float8
    WHEN c.mode = 'bridge' AND coalesce(c.routing->>'fallback', '') <> 'ai' THEN ${bridgePerMinute}::float8
    ELSE ${prices.callPerMinute}::float8 END)`;
  const columns = Prisma.sql`("id", "organizationId", "workspaceId", "kind", "quantity", "sourceType", "sourceId", "costUsd", "amountUsd", "detail", "occurredAt")`;
  const counts = await Promise.all([
    prisma.$executeRaw`
      INSERT INTO "UsageEvent" ${columns}
      SELECT 'ai_usage:' || u.id, u."organizationId", u."workspaceId", 'provider',
             CASE WHEN u."providerType" IN ('llm', 'embedding') THEN u."inputTokens" + u."outputTokens" WHEN u."providerType" = 'tts' THEN COALESCE(u.characters, 0)
                  WHEN u."providerType" IN ('email', 'search') THEN 1 ELSE COALESCE(u.seconds, 0) END,
             'ai_usage', u.id, p.cost,
             -- Own keys are paid to the vendor directly; telephony is billed on the call's minutes instead.
             CASE WHEN u."credentialId" IS NOT NULL OR u."providerType" = 'telephony' THEN 0 ELSE p.cost * ${multiplier}::float8 END,
             jsonb_build_object('providerType', u."providerType", 'provider', u.provider, 'model', u.model, 'task', u.task,
                                'operation', u.operation, 'credentialId', u."credentialId", 'requestId', u."requestId",
                                'inputTokens', u."inputTokens", 'outputTokens', u."outputTokens", 'seconds', u.seconds,
                                'characters', u.characters, 'success', u.success, 'employeeId', u."employeeId", 'workflowId', u."workflowId"),
             u."createdAt"
      FROM "AiUsage" u
      CROSS JOIN LATERAL (SELECT COALESCE(u."costUsd", CASE WHEN u."credentialId" IS NULL THEN CASE u."providerType"
               WHEN 'stt' THEN u.seconds / 60.0 * ${prices.sttPerMinute}::float8
               WHEN 'tts' THEN u.characters / 1000.0 * ${prices.ttsPer1kChars}::float8
               WHEN 'email' THEN ${prices.emailPerSend}::float8 END END) AS cost) p
      WHERE u."createdAt" >= ${since} ${org(Prisma.sql`u."organizationId"`)}
      ON CONFLICT ("id") DO NOTHING`,
    prisma.$executeRaw`
      INSERT INTO "UsageEvent" ${columns}
      SELECT 'channel_message:' || m.id, m."organizationId", m."workspaceId", 'provider', 1, 'channel_message', m.id,
             CASE WHEN n."connectionId" IS NULL THEN ${prices.smsPerSend}::float8 END,
             CASE WHEN n."connectionId" IS NULL THEN ${prices.smsPerSend}::float8 * ${multiplier}::float8 ELSE 0 END,
             jsonb_build_object('providerType', 'sms', 'connectionId', n."connectionId", 'employeeId', m."employeeId"), m."createdAt"
      FROM "ChannelMessage" m
      LEFT JOIN "PhoneNumber" n ON n.number = m."from"
      WHERE m.channel = 'sms' AND m.direction = 'OUTBOUND' AND m.status = 'SENT' AND m."createdAt" >= ${since} ${org(Prisma.sql`m."organizationId"`)}
      ON CONFLICT ("id") DO NOTHING`,
    prisma.$executeRaw`
      INSERT INTO "UsageEvent" ${columns}
      SELECT 'conversation:' || c.id, c."organizationId", c."workspaceId", 'conversation', 1, 'conversation', c.id, NULL, NULL,
             jsonb_build_object('channel', c.channel, 'employeeId', c."employeeId"), c."createdAt"
      FROM "Conversation" c
      WHERE c.channel <> ${EVALUATION_CHANNEL} AND c."createdAt" >= ${since} ${org(Prisma.sql`c."organizationId"`)}
      ON CONFLICT ("id") DO NOTHING`,
    prisma.$executeRaw`
      INSERT INTO "UsageEvent" ${columns}
      SELECT 'conversation_message:' || m.id, c."organizationId", c."workspaceId", 'message', 1, 'conversation_message', m.id, NULL,
             -- A call's replies are part of its minutes.
             CASE WHEN m."ownKey" AND c.channel <> 'voice' THEN ${prices.ownMessage ?? 0}::float8 END,
             jsonb_build_object('conversationId', c.id, 'channel', c.channel, 'employeeId', c."employeeId", 'model', m.model), m."createdAt"
      FROM "ConversationMessage" m JOIN "Conversation" c ON c.id = m."conversationId"
      WHERE m.role = 'ASSISTANT' AND c.channel <> ${EVALUATION_CHANNEL} AND m."createdAt" >= ${since} ${org(Prisma.sql`c."organizationId"`)}
      ON CONFLICT ("id") DO NOTHING`,
    prisma.$executeRaw`
      INSERT INTO "UsageEvent" ${columns}
      SELECT 'call:' || c.id, c."organizationId", c."workspaceId", 'voice_minutes', m.minutes, 'call', c.id,
             CASE WHEN c."connectionId" IS NULL THEN m.minutes * ${callPrice} END,
             CASE WHEN c."connectionId" IS NOT NULL THEN m.minutes * ${prices.ownCallPerMinute ?? 0}::float8 ELSE m.minutes * ${callPrice} * ${multiplier}::float8 END,
             jsonb_build_object('direction', c.direction, 'provider', c.provider, 'seconds', c."durationSec", 'connectionId', c."connectionId", 'employeeId', c."employeeId", 'mode', c.mode),
             c."endedAt"
      FROM "Call" c
      CROSS JOIN LATERAL (SELECT CEIL(c."durationSec" / 60.0)::float8 AS minutes) m
      WHERE c."durationSec" IS NOT NULL AND c."endedAt" < ${new Date(Date.now() - CALL_SETTLE_MS)}
        AND c."createdAt" >= ${since}::timestamp - interval '1 hour' ${org(Prisma.sql`c."organizationId"`)}
      ON CONFLICT ("id") DO NOTHING`,
    prisma.$executeRaw`
      INSERT INTO "UsageEvent" ${columns}
      SELECT 'tool_execution:' || t.id, t."organizationId", t."workspaceId", 'tool_call', 1, 'tool_execution', t.id, NULL, CASE WHEN t.status = 'SUCCEEDED' THEN ${prices.toolCall ?? null}::float8 END,
             jsonb_build_object('tool', t.tool, 'status', t.status, 'conversationId', t."conversationId", 'employeeId', t."employeeId"), t."createdAt"
      FROM "ToolExecution" t
      WHERE t.status IN ('SUCCEEDED', 'FAILED') AND t."createdAt" >= ${since} ${org(Prisma.sql`t."organizationId"`)}
      ON CONFLICT ("id") DO NOTHING`,
    prisma.$executeRaw`
      INSERT INTO "UsageEvent" ${columns}
      SELECT 'workflow_execution:' || w.id, w."organizationId", w."workspaceId", 'workflow_run', 1, 'workflow_execution', w.id, NULL, ${prices.workflowRun ?? null}::float8,
             jsonb_build_object('workflowId', w."workflowId", 'startedBy', w."startedBy"), w."createdAt"
      FROM "WorkflowExecution" w
      WHERE w."createdAt" >= ${since} ${org(Prisma.sql`w."organizationId"`)}
      ON CONFLICT ("id") DO NOTHING`,
    // Besides Meta's price of a template: these two take a fee for every message, in and out. An id of its own, so a template has both.
    prices.whatsappCarrierPerMessage
      ? prisma.$executeRaw`
      INSERT INTO "UsageEvent" ${columns}
      SELECT 'whatsapp_carrier:' || m.id, m."organizationId", m."workspaceId", 'provider', 1, 'channel_message', m.id,
             ${prices.whatsappCarrierPerMessage}::float8, ${prices.whatsappCarrierPerMessage}::float8 * ${multiplier}::float8,
             jsonb_build_object('providerType', 'whatsapp_carrier', 'provider', c.config->>'provider', 'direction', m.direction, 'employeeId', m."employeeId"), m."createdAt"
      FROM "ChannelMessage" m JOIN "EmployeeChannel" c ON c.id = m."channelId"
      WHERE m.channel = 'whatsapp' AND c.config->>'provider' IN ('twilio', 'telnyx') AND c.config->>'connectionId' IS NULL
        AND (m.direction = 'INBOUND' OR m.status NOT IN ('FAILED', 'PENDING')) AND m."createdAt" >= ${since} ${org(Prisma.sql`m."organizationId"`)}
      ON CONFLICT ("id") DO NOTHING`
      : 0,
    whatsappTemplates(organizationId, since, multiplier, prices.whatsappTemplatePerSend ?? null),
    // Only the sweep over everyone: it adds up every file, too much to do before each message.
    organizationId ? 0 : storedFiles(multiplier, prices.databaseGbMonth ?? 0),
  ]);
  return counts.reduce((a, b) => a + b, 0);
}

/** Today's share of what each organization keeps in the platform's storage, at the price saved with that storage, or in the database. */
async function storedFiles(multiplier: number, databaseGbMonth: number) {
  if (!databaseGbMonth && (await prisma.platformProvider.count({ where: { type: "storage" } })) === 0) return 0;
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  return prisma.$executeRaw`
    INSERT INTO "UsageEvent" ("id", "organizationId", "kind", "quantity", "sourceType", "sourceId", "costUsd", "amountUsd", "detail", "occurredAt")
    SELECT 'storage:' || f.org || ':' || ${day}, f.org, 'provider', sum(f.gb), 'storage', ${day}, sum(f.gb * f.price) / 30, sum(f.gb * f.price) / 30 * ${multiplier}::float8,
           jsonb_build_object('providerType', 'storage'), ${now}
    FROM (
      SELECT s.org, s.bytes / 1e9::float8 AS gb, CASE WHEN s.place IS NULL THEN ${databaseGbMonth}::float8 ELSE (p.configuration->>'costPerUnit')::float8 END AS price
      FROM (SELECT "organizationId" AS org, "storageConnectionId" AS place, "sizeBytes"::float8 AS bytes FROM "KnowledgeDocument"
            UNION ALL SELECT "organizationId", "storageConnectionId", "sizeBytes"::float8 FROM "CallRecording") s
      LEFT JOIN "PlatformProvider" p ON p.id = s.place AND p.type = 'storage'
      -- Files in the customer's own storage have a place that is not ours.
      WHERE p.id IS NOT NULL OR (s.place IS NULL AND ${databaseGbMonth}::float8 > 0)
    ) f
    GROUP BY f.org
    ON CONFLICT ("id") DO NOTHING`;
}

/**
 * WhatsApp template sends from the platform's numbers (the channel has no `connectionId`): Meta's price for the
 * recipient's country and the category the provider listed when it was sent (unknown: marketing), or the flat price, plus the
 * markup, the same rule as the broadcast estimate. Priced here rather than in SQL because the table is in TS.
 */
async function whatsappTemplates(organizationId: string | null, since: Date, multiplier: number, flatPrice: number | null) {
  const rows = await prisma.$queryRaw<{ id: string; organizationId: string; workspaceId: string; employeeId: string; to: string | null; template: string; createdAt: Date; category: string | null; broadcastId: string | null }[]>`
    SELECT m.id, m."organizationId", m."workspaceId", m."employeeId", m."to", m.template, m."createdAt", coalesce(m."templateCategory", b.template->>'category') AS category, b.id AS "broadcastId"
    FROM "ChannelMessage" m
    LEFT JOIN "EmployeeChannel" c ON c.id = m."channelId"
    LEFT JOIN "BroadcastRecipient" r ON r."channelMessageId" = m.id
    LEFT JOIN "Broadcast" b ON b.id = r."broadcastId"
    WHERE m.channel = 'whatsapp' AND m.direction = 'OUTBOUND' AND m.template IS NOT NULL AND m.status NOT IN ('FAILED', 'PENDING')
      -- templateCategory is set only on platform-number sends, so a channel deleted or moved since still bills (older rows: the channel's config).
      AND (m."templateCategory" IS NOT NULL OR (c.id IS NOT NULL AND c.config->>'connectionId' IS NULL)) AND m."createdAt" >= ${since} ${organizationId ? Prisma.sql`AND m."organizationId" = ${organizationId}` : Prisma.empty}
      AND NOT EXISTS (SELECT 1 FROM "UsageEvent" u WHERE u.id = 'channel_message:' || m.id)`;
  if (rows.length === 0) return 0;
  const { count } = await prisma.usageEvent.createMany({
    data: rows.map((m) => {
      const category: TemplateCategory = TEMPLATE_CATEGORIES.includes(m.category as TemplateCategory) ? (m.category as TemplateCategory) : "marketing";
      const cost = estimateBroadcast([m.to ?? ""], category, 0, flatPrice).costUsd;
      return {
        id: `channel_message:${m.id}`,
        organizationId: m.organizationId,
        workspaceId: m.workspaceId,
        kind: "provider",
        quantity: 1,
        sourceType: "channel_message",
        sourceId: m.id,
        costUsd: cost,
        amountUsd: cost * multiplier,
        detail: { providerType: "whatsapp_template", template: m.template, category, employeeId: m.employeeId, broadcastId: m.broadcastId },
        occurredAt: m.createdAt,
      };
    }),
    skipDuplicates: true,
  });
  return count;
}

/** Prices and markup from the server's environment: BILLING_MARKUP (a fraction; unset = 0.2) and BILLING_PRICE_* for the platform's providers. */
export function meterConfigFromEnv(env: Record<string, string | undefined> = process.env): MeterConfig {
  const num = (name: string) => {
    const v = env[name];
    return v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
  };
  return {
    // Unset must not mean sold at cost.
    markup: num("BILLING_MARKUP") ?? 0.2,
    prices: {
      sttPerMinute: num("BILLING_PRICE_STT_MINUTE"),
      ttsPer1kChars: num("BILLING_PRICE_TTS_1K_CHARS"),
      callPerMinute: num("BILLING_PRICE_CALL_MINUTE"),
      webCallPerMinute: num("BILLING_PRICE_WEB_CALL_MIN") ?? 0,
      bridgePerMinute: num("BILLING_PRICE_BRIDGE_MINUTE"),
      emailPerSend: num("BILLING_PRICE_EMAIL"),
      // about 0.25 rupees; the platform currency is USD
      smsPerSend: num("BILLING_PRICE_SMS") ?? 0.003,
      whatsappTemplatePerSend: num("BILLING_PRICE_WHATSAPP_TEMPLATE"),
      ownCallPerMinute: num("BILLING_FEE_OWN_CALL_MINUTE") ?? 0.02,
      ownMessage: num("BILLING_FEE_OWN_MESSAGE") ?? 0.002,
      toolCall: num("BILLING_FEE_TOOL_CALL") ?? 0.001,
      workflowRun: num("BILLING_FEE_WORKFLOW_RUN") ?? 0.002,
      whatsappCarrierPerMessage: num("BILLING_PRICE_WHATSAPP_CARRIER") ?? 0.005,
      databaseGbMonth: num("BILLING_PRICE_DATABASE_GB") ?? 0.35,
      usdToInr: num("BILLING_USD_TO_INR") || 88,
    },
  };
}
