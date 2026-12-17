// What owners control for the whole app: the platform's own provider of each type (used by every organization without its
// own), what usage costs and the markup on it, and two switches (sign-ups, AI answers).
// Resolution: the organization's own provider -> the one saved here -> .env. Read from memory on every request; a save applies at
// once here, through Redis on the other API processes, and within 30 seconds without it. Keys are sealed and never sent back.
// Owners save as many providers as they like; one per type is the default. Phone numbers, WhatsApp numbers and stored files
// stay on the account they started with: the default decides only about new ones. A new embedding model waits until every
// document has its vectors.
import { randomUUID } from "node:crypto";
import type { AIProvider, EmbeddingProvider } from "@workforce/ai-provider";
import { createEmbedder, createProvider, EMBEDDING_DIMENSIONS, maxOutputTokensFromEnv, modelInfo } from "@workforce/ai-provider";
import { resendEmail, type ChannelSender, type EmailProvider, type WhatsAppProvider } from "@workforce/channels";
import { Prisma, prisma } from "@workforce/database";
import { embeddingProgress, embedMissing } from "@workforce/knowledge";
import { openCredentials, redact, registryEntry, scrubSecrets, sealCredentials, testConnection, type Conn, type ObjectStorage } from "@workforce/providers";
import {
  checkFields,
  DEFAULT_PROVIDER_TYPES,
  platformPricesSchema,
  platformTaxSchema,
  platformProviderMeta,
  providerMeta,
  removeDefaultProviderSchema,
  saveControlsSchema,
  saveDefaultProviderSchema,
  savePricesSchema,
  saveTaxSchema,
  testDefaultProviderSchema,
  type DefaultProviderTest,
  type DefaultProviderType,
  type ModelInfo,
  type PlatformControls,
  type PlatformDefaultProvider,
  type PlatformDefaults,
  type PlatformPrices,
  type PlatformTax,
} from "@workforce/shared";
import type { STTProvider } from "@workforce/stt";
import { exotelNumber, exotelToken, TelephonyError, type TelephonyProvider } from "@workforce/telephony";
import { safeFetch } from "@workforce/tools";
import type { TTSProvider } from "@workforce/tts";
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Platform, ProviderFactory } from "../ai.ts";
import { httpError } from "../auth.ts";
import type { MeterConfig } from "../billing/meter.ts";
import { platformChangeEmail } from "../email-templates.ts";
import { assertPublicFields, fieldIssues, hintsOf, nonEmpty, webhookUrlsOf } from "../providers/routes.ts";
import type { Broadcast, Counter } from "../shared.ts";
import { platformAdmin, platformAudit, platformOwner, withCode, type PlatformActor, type PlatformKeys } from "./auth.ts";

type Row = Prisma.PlatformProviderGetPayload<object>;
type Speech<T> = { provider: T; /** US dollars per minute, or per 1,000 characters. */ costPerUnit: number };
/** Who sends the platform's email, and from which address. */
export type PlatformMail = { sender: ChannelSender; from: string; name: string; /** US dollars per email; null: BILLING_PRICE_EMAIL. */ cost: number | null };
type Embedding = { row: Row; embedder: EmbeddingProvider; /** US dollars per million tokens. */ costPerUnit: number };
type Snapshot = {
  /** The default of each type first. */
  rows: Row[];
  /** By row id. */
  problems: Record<string, string>;
  llm: Platform | null;
  stt: Speech<STTProvider> | null;
  tts: Speech<TTSProvider> | null;
  /** Every saved account, the default first: numbers stay with theirs. */
  telephony: TelephonyProvider[];
  whatsapp: WhatsAppProvider[];
  email: PlatformMail | null;
  /** Saved Resend accounts that can receive. */
  receivers: EmailProvider[];
  search: { apiKey: string; costPerUnit: number } | null;
  /** Where new files go, and every bucket that still holds some. */
  storage: { id: string; storage: ObjectStorage } | null;
  buckets: Map<string, ObjectStorage>;
  embedding: Embedding | null;
  /** A new embedding model, not used for searches yet. */
  nextEmbedding: Embedding | null;
  prices: PlatformPrices | null;
  /** Our GST registration; null: no GST is added to wallet money. */
  tax: PlatformTax | null;
  controls: PlatformControls;
};

const REFRESH_MS = 30_000;
const TESTS_PER_MINUTE = 10;
const OPEN: PlatformControls = { signupsOpen: true, aiPaused: false };
const KEY_UNREADABLE = "The saved key cannot be opened: AI_CREDENTIALS_KEY changed on the server. Save the key again.";
/** Settings that may change while the saved key is reused. Any other one can decide where the key is sent, so it needs the key again. */
const KEEPS_KEY = new Set(["model", "defaultModel", "models", "voice", "costPerUnit", "from", "numbers"]);
const EMPTY = { rows: [], problems: {}, llm: null, stt: null, tts: null, telephony: [], whatsapp: [], email: null, receivers: [], search: null, storage: null, embedding: null, nextEmbedding: null } satisfies Partial<Snapshot>;

const configOf = (row: Pick<Row, "configuration">) => row.configuration as Record<string, unknown>;
const textOf = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const numbersOf = (configuration: Record<string, unknown>) => new Set(textOf(configuration.numbers).split(/[\s,]+/).filter(Boolean).map(exotelNumber));

/** What tells two accounts of a type apart: one per provider, per bucket, per embedding model. */
function placeOf(type: DefaultProviderType, providerId: string, configuration: Record<string, unknown>) {
  if (type === "embedding") return `${providerId}/${textOf(configuration.model)}`;
  if (type === "storage") return [providerId, ...(platformProviderMeta(type, providerId)?.configFields ?? []).map((f) => textOf(configuration[f.key]) || String(f.default ?? ""))].join("/");
  return providerId;
}

/** The vendor's account, so a key of another account, which does not have our numbers, is noticed. Meta's has no id to compare. */
const accountOf = (type: DefaultProviderType, id: string, credentials: Record<string, string>, configuration: Record<string, unknown>): string | null => {
  const accounts: Record<string, string | undefined> = {
    "telephony/twilio": credentials.accountSid,
    "telephony/telnyx": textOf(configuration.applicationId),
    "telephony/signalwire": credentials.projectId,
    "telephony/plivo": credentials.authId,
    "telephony/exotel": textOf(configuration.accountSid),
    "telephony/vonage": credentials.applicationId,
    "messaging/twilio_whatsapp": credentials.accountSid,
    "messaging/telnyx_whatsapp": credentials.publicKey,
  };
  return accounts[`${type}/${id}`]?.trim() || null;
};

/** One change at a time, so a type never ends up with two defaults. */
const lock = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('platform-provider'))`;

/** Numbers, addresses or files that only this account can serve. */
async function inUse(type: string, row: Pick<Row, "id" | "providerId" | "credentialHints">): Promise<number> {
  if (type === "telephony") return prisma.phoneNumber.count({ where: { provider: row.providerId, connectionId: null } });
  if (type === "messaging") {
    const [found] = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM "EmployeeChannel"
      WHERE kind = 'whatsapp' AND config->>'connectionId' IS NULL AND coalesce(config->>'provider', 'meta') = ${row.providerId.replace(/_whatsapp$/, "")}`;
    return found?.n ?? 0;
  }
  if (type === "storage") {
    const where = { storageConnectionId: row.id };
    const [documents, recordings] = await Promise.all([prisma.knowledgeDocument.count({ where }), prisma.callRecording.count({ where })]);
    return documents + recordings;
  }
  // Only a Resend account with its webhook secret receives.
  if (type === "email" && (row.credentialHints as Record<string, string>).webhookSecret) return prisma.employeeChannel.count({ where: { kind: "email" } });
  return 0;
}

/** What a model costs: the owner's figures, else the built-in list. */
const priced = (kind: string, model: string, config: Record<string, unknown>) => modelInfo(kind, model, (config.models as ModelInfo[] | undefined) ?? []);

export type DefaultsDeps = {
  /** False: only the defaults and .env (test apps share the database with development). */
  enabled: boolean;
  /** AI_CREDENTIALS_KEY, and the previous one while rotating. */
  secret: string | null;
  previousSecret: string | null;
  fetch?: typeof fetch;
  userFetch?: typeof fetch;
  create?: ProviderFactory;
  publicUrl: string | null;
  broadcast: Broadcast;
  log: FastifyBaseLogger;
};

export type PlatformDefaultsService = ReturnType<typeof platformDefaults>;

export function platformDefaults(deps: DefaultsDeps) {
  const create = deps.create ?? createProvider;
  let now: Snapshot = { ...EMPTY, buckets: new Map(), prices: null, tax: null, controls: OPEN };
  const base = deps.publicUrl?.replace(/\/+$/, "");

  const connOf = (credentials: Record<string, string>, configuration: Record<string, unknown>): Conn => ({
    credentials,
    configuration,
    fetch: deps.fetch ?? fetch,
    userFetch: deps.userFetch ?? safeFetch,
  });

  const llmOf = (kind: string, { credentials, configuration, userFetch }: Conn): Platform => {
    const main = textOf(configuration.defaultModel);
    const baseUrl = textOf(configuration.baseUrl).replace(/\/+$/, "");
    // An organization may have asked the platform for a model by name. One this provider has no price for (it belonged to the
    // provider before, say) would fail or be free, so the default answers instead. OpenRouter serves every model and reports its cost.
    const served = (model?: string) => (model && (kind === "openrouter" || priced(kind, model, configuration)?.inputPricePerM != null) ? model : main);
    return {
      kind,
      get: (model): AIProvider =>
        create(kind, {
          model: served(model),
          maxOutputTokens: maxOutputTokensFromEnv(),
          apiKey: credentials.apiKey,
          ...(kind === "openai_compatible" && { baseUrl, fetch: userFetch }),
        }),
      info: (model) => priced(kind, served(model), configuration),
    };
  };

  const open = (row: Row) => {
    if (!deps.secret) throw new Error(KEY_UNREADABLE);
    let opened: ReturnType<typeof openCredentials>;
    try {
      opened = openCredentials(row.encryptedCredentials, { current: deps.secret, previous: deps.previousSecret });
    } catch {
      throw new Error(KEY_UNREADABLE);
    }
    if (opened.stale)
      void prisma.platformProvider
        .updateMany({ where: { id: row.id, encryptedCredentials: row.encryptedCredentials }, data: { encryptedCredentials: sealCredentials(opened.credentials, deps.secret) } })
        .catch((err: unknown) => deps.log.warn({ err }, "Re-sealing a default provider's key failed"));
    return opened.credentials;
  };

  const telephonyOf = (providerId: string, conn: Conn): TelephonyProvider => {
    const provider = registryEntry("telephony", providerId)!.build(conn);
    if (providerId !== "exotel") return provider;
    const ours = numbersOf(conn.configuration);
    return {
      ...provider,
      async configureNumber(number, urls) {
        if (!ours.has(exotelNumber(number))) throw new TelephonyError(`${number} is not a number in this Exotel account`);
        return provider.configureNumber(number, urls);
      },
    };
  };
  const whatsappOf = (providerId: string, conn: Conn) =>
    registryEntry("messaging", providerId)!.build(conn, base && `${base}/channels/whatsapp/${providerId.replace(/_whatsapp$/, "")}/webhook`);
  const embedderOf = (providerId: string, conn: Conn) => createEmbedder(providerId, { model: textOf(conn.configuration.model), apiKey: conn.credentials.apiKey ?? "", fetch: conn.fetch });

  async function load() {
    const [rows, settings] = await Promise.all([prisma.platformProvider.findMany({ orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }] }), prisma.platformSettings.findUnique({ where: { id: "app" } })]);
    const prices = platformPricesSchema.safeParse(settings?.prices);
    if (settings?.prices && !prices.success) deps.log.error("The saved prices cannot be read; .env's BILLING_* apply");
    const next: Snapshot = {
      ...EMPTY,
      rows,
      problems: {},
      telephony: [],
      whatsapp: [],
      receivers: [],
      buckets: new Map(),
      prices: prices.data ?? null,
      tax: platformTaxSchema.safeParse(settings?.tax).data ?? null,
      controls: settings ? { signupsOpen: settings.signupsOpen, aiPaused: settings.aiPaused } : OPEN,
    };
    for (const row of rows) {
      const type = row.type as DefaultProviderType;
      try {
        const conn = connOf(open(row), configOf(row));
        const costPerUnit = Number(conn.configuration.costPerUnit);
        // Saved only, to switch to later. Numbers, files and received email still need theirs.
        if (!row.isDefault && !row.preparing && !["telephony", "messaging", "email", "storage"].includes(type)) continue;
        if (type === "llm") next.llm = llmOf(row.providerId, conn);
        else if (type === "stt") next.stt = { provider: registryEntry("stt", row.providerId)!.build(conn), costPerUnit };
        else if (type === "tts") next.tts = { provider: registryEntry("tts", row.providerId)!.build(conn), costPerUnit };
        else if (type === "telephony") next.telephony.push(telephonyOf(row.providerId, conn));
        else if (type === "messaging") next.whatsapp.push(whatsappOf(row.providerId, conn));
        else if (type === "search") next.search = { apiKey: registryEntry("search", row.providerId)!.build(conn).apiKey, costPerUnit };
        else if (type === "email") {
          if (row.isDefault) next.email = { sender: registryEntry("email", row.providerId)!.build(conn), from: textOf(conn.configuration.from), name: row.providerId, cost: costPerUnit };
          if (row.providerId === "resend" && conn.credentials.webhookSecret)
            next.receivers.push(resendEmail({ apiKey: conn.credentials.apiKey ?? "", webhookSecret: conn.credentials.webhookSecret, fetch: conn.fetch }));
        } else if (type === "storage") {
          const storage = registryEntry("storage", row.providerId)!.build(conn);
          next.buckets.set(row.id, storage);
          if (row.isDefault) next.storage = { id: row.id, storage };
        } else if (type === "embedding") next[row.preparing ? "nextEmbedding" : "embedding"] = { row, embedder: embedderOf(row.providerId, conn), costPerUnit };
      } catch (err) {
        next.problems[row.id] = scrubSecrets(err instanceof Error ? err.message : String(err));
        deps.log.error({ type, providerId: row.providerId, problem: next.problems[row.id] }, "A default provider cannot be used; .env serves instead");
      }
    }
    now = next;
  }

  /** One load at a time, in order, so an older read never replaces a newer one. A failed read keeps what is known. */
  let loading: Promise<void> = Promise.resolve();
  const refresh = () => {
    if (!deps.enabled) return Promise.resolve();
    return (loading = loading.then(load).catch((err: unknown) => deps.log.error({ err }, "Reading the platform's settings failed; the last known ones stay")));
  };
  const announce = deps.broadcast<null>("platform-defaults", () => void refresh());
  const timer = deps.enabled ? setInterval(() => void refresh(), REFRESH_MS) : undefined;
  timer?.unref();

  /** After a save: this process reads it before the request is answered, the others as soon as they hear of it. */
  const changed = async () => {
    announce(null);
    await refresh();
  };

  let embeddingError: string | null = null;
  let round: Promise<void> | null = null;
  /**
   * Gives every document vectors of a newly chosen model, then makes it the default: until then searches keep using the old
   * one and find everything. Without a change waiting, fills in what is missing for the model in use (files processed by
   * another API process during the switch). Every minute, up to `budgetMs`; never fails.
   */
  const prepareEmbeddings = (active: () => EmbeddingProvider, budgetMs = 45_000): Promise<void> =>
    (round ??= (async () => {
      try {
        const next = now.nextEmbedding;
        const finished = await embedMissing(next?.embedder ?? active(), Date.now() + budgetMs);
        embeddingError = null;
        // shortcut: the old model's vectors stay, so going back is quick; delete them if the table grows too large
        if (!next || !finished) return;
        await prisma.$transaction(async (tx) => {
          await lock(tx);
          if (!(await tx.platformProvider.findFirst({ where: { id: next.row.id, preparing: true } }))) return; // cancelled meanwhile
          await tx.platformProvider.updateMany({ where: { type: "embedding", id: { not: next.row.id } }, data: { isDefault: false } });
          await tx.platformProvider.update({ where: { id: next.row.id }, data: { isDefault: true, preparing: false } });
        });
        await changed();
      } catch (err) {
        embeddingError = scrubSecrets(err instanceof Error ? err.message : String(err)).slice(0, 300);
        deps.log.warn({ problem: embeddingError }, "Preparing knowledge for the embedding model failed; tried again in a minute");
      }
    })().finally(() => (round = null)));

  return {
    get current() {
      return now;
    },
    connOf,
    llmOf,
    telephonyOf,
    whatsappOf,
    embedderOf,
    open,
    refresh,
    changed,
    prepareEmbeddings,
    /** The saved providers in use, for the status page's checks. One that cannot be used is left out: .env serves instead. */
    saved: () =>
      now.rows
        .filter((row) => !now.problems[row.id] && (row.isDefault || row.type === "telephony" || row.type === "messaging"))
        .map((row) => ({ type: row.type as DefaultProviderType, providerId: row.providerId, conn: connOf(open(row), configOf(row)) })),
    get embeddingError() {
      return embeddingError;
    },
    close: () => clearInterval(timer),
  };
}

const typeParams = z.object({ type: z.enum(DEFAULT_PROVIDER_TYPES) });
const LABELS: Record<DefaultProviderType, string> = {
  llm: "Language model",
  stt: "Speech to text",
  tts: "Text to speech",
  telephony: "Phone calls",
  messaging: "WhatsApp",
  email: "Email",
  search: "Web search",
  storage: "File storage",
  embedding: "Knowledge search",
};

export function platformDefaultsRoutes(
  app: FastifyInstance,
  deps: {
    defaults: PlatformDefaultsService;
    secret: string | null;
    keys: PlatformKeys | null;
    /** .env's providers, shown while nothing is saved. */
    env: {
      llm: Platform;
      stt: STTProvider | null;
      tts: TTSProvider | null;
      telephony: TelephonyProvider[];
      whatsapp: WhatsAppProvider[];
      email: string | null;
      embedder: () => EmbeddingProvider;
      meter: MeterConfig;
      /** .env's account ids, by "type/provider" (accountOf). */
      accounts: Record<string, string | undefined>;
    };
    /** The embedder in use, saved or .env's. */
    embedder: () => EmbeddingProvider;
    count: Counter;
    mail: () => PlatformMail | null;
    publicUrl: string | null;
    dashboardOrigin: string;
  },
) {
  const { defaults } = deps;
  const keys = () => {
    if (!deps.keys) throw httpError(503, "PLATFORM_AUTH_KEY is not set, so platform sign-in is off");
    return deps.keys;
  };

  const envModel = () => {
    try {
      return deps.env.llm.get().model;
    } catch {
      return null; // .env names no usable language model
    }
  };

  /** What .env has for a type: the provider's name, and its model when it has one. */
  const envProvider = (type: DefaultProviderType): { providerId: string | null; model: string | null } => {
    if (type === "llm") {
      const model = envModel();
      return { providerId: model && deps.env.llm.kind, model };
    }
    if (type === "embedding")
      try {
        const { name, model } = deps.env.embedder();
        return { providerId: name, model };
      } catch {
        return { providerId: null, model: null };
      }
    const name = { stt: deps.env.stt?.name, tts: deps.env.tts?.name, telephony: deps.env.telephony[0]?.name, messaging: deps.env.whatsapp[0] && `${deps.env.whatsapp[0].name}_whatsapp`, email: deps.env.email, search: null, storage: null }[type];
    return { providerId: name ?? null, model: null };
  };

  /** The addresses the provider's console needs. Exotel's carries a token made from its API token. */
  const webhooksOf = (row: Row) => {
    let token: string | undefined;
    if (row.providerId === "exotel")
      try {
        token = exotelToken(defaults.open(row).apiToken ?? "");
      } catch {
        return null; // the key cannot be opened: `problem` says so
      }
    return webhookUrlsOf({ id: null, providerType: row.type, providerId: row.providerId }, deps.publicUrl, token);
  };

  const infoOf = async (row: Row, names: Map<string, string>): Promise<PlatformDefaultProvider> => {
    const configuration = configOf(row);
    return {
      id: row.id,
      isDefault: row.isDefault,
      type: row.type as DefaultProviderType,
      source: "saved",
      providerId: row.providerId,
      model: textOf(configuration.defaultModel ?? configuration.model) || null,
      configuration,
      hints: row.credentialHints as Record<string, string>,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: names.get(row.updatedBy) ?? null,
      problem: defaults.current.problems[row.id] ?? null,
      inUse: await inUse(row.type, row),
      webhookUrls: webhooksOf(row),
      preparing: row.preparing ? { ...(await embeddingProgress(textOf(configuration.model))), error: defaults.embeddingError } : null,
    };
  };

  const overview = async (owner: boolean): Promise<PlatformDefaults> => {
    const { rows, prices, controls, tax } = defaults.current;
    if (!owner) {
      // Staff learn which provider serves each type, not what it costs or how it is set up.
      const providers = DEFAULT_PROVIDER_TYPES.map((type): PlatformDefaultProvider => {
        const row = rows.find((r) => r.type === type && r.isDefault);
        const { providerId, model } = row ? { providerId: row.providerId, model: textOf(configOf(row).defaultModel ?? configOf(row).model) || null } : envProvider(type);
        return { id: null, isDefault: true, type, source: row ? "saved" : providerId ? "env" : "none", providerId, model, configuration: {}, hints: {}, updatedAt: null, updatedBy: null, problem: null, inUse: 0, webhookUrls: null, preparing: null };
      });
      return { canStoreKeys: deps.secret !== null, providers, others: [], prices: null, controls: null, tax: null };
    }
    const admins = await prisma.platformAdmin.findMany({ where: { id: { in: rows.map((r) => r.updatedBy) } }, select: { id: true, email: true } });
    const names = new Map(admins.map((a) => [a.id, a.email]));
    const head = (type: DefaultProviderType): PlatformDefaultProvider | Promise<PlatformDefaultProvider> => {
      const row = rows.find((r) => r.type === type && r.isDefault);
      if (row) return infoOf(row, names);
      const { providerId, model } = envProvider(type);
      return { id: null, isDefault: true, type, source: providerId ? "env" : "none", providerId, model, configuration: {}, hints: {}, updatedAt: null, updatedBy: null, problem: null, inUse: 0, webhookUrls: null, preparing: null };
    };
    const env = deps.env.meter;
    return {
      canStoreKeys: deps.secret !== null,
      providers: await Promise.all(DEFAULT_PROVIDER_TYPES.map(head)),
      others: await Promise.all(rows.filter((r) => !r.isDefault).map((r) => infoOf(r, names))),
      prices: prices
        ? { ...prices, source: "saved" }
        : {
            markup: env.markup,
            sttPerMinute: env.prices.sttPerMinute,
            ttsPer1kChars: env.prices.ttsPer1kChars,
            callPerMinute: env.prices.callPerMinute,
            webCallPerMinute: env.prices.webCallPerMinute ?? 0,
            bridgePerMinute: env.prices.bridgePerMinute ?? null,
            emailPerSend: env.prices.emailPerSend,
            smsPerSend: env.prices.smsPerSend,
            whatsappTemplatePerSend: env.prices.whatsappTemplatePerSend ?? null,
            ownCallPerMinute: env.prices.ownCallPerMinute ?? 0,
            ownMessage: env.prices.ownMessage ?? 0,
            toolCall: env.prices.toolCall ?? 0,
            workflowRun: env.prices.workflowRun ?? 0,
            whatsappCarrierPerMessage: env.prices.whatsappCarrierPerMessage ?? 0,
            databaseGbMonth: env.prices.databaseGbMonth ?? 0,
            usdToInr: env.prices.usdToInr ?? 88,
            source: "env",
          },
      controls,
      tax,
    };
  };

  /**
   * Every owner hears of every change, so one made with a stolen session does not go unnoticed. Through the email account used
   * before the change first: a new one could be somebody else's. Never fails the change.
   */
  const tellOwners = async (actor: PlatformActor, what: string, before: PlatformMail | null) => {
    const mails = [before, deps.mail()].filter((m) => m !== null);
    if (mails.length === 0) return app.log.warn("No email provider: owners are not emailed about this platform change");
    const { subject, text, html } = platformChangeEmail({ who: actor.email, what, url: `${deps.dashboardOrigin}/platform/audit` });
    const owners = await prisma.platformAdmin.findMany({ where: { role: "OWNER", status: "ACTIVE" }, select: { email: true } });
    for (const { email: to } of owners) {
      let failure: unknown;
      for (const { sender, from } of mails)
        try {
          await sender.send({ address: from, to, subject, text, html });
          failure = undefined;
          break;
        } catch (err) {
          failure = err;
        }
      if (failure) app.log.error({ err: failure }, "An owner could not be emailed about a platform change");
    }
  };

  const saved = async (req: FastifyRequest, actor: PlatformActor, action: string, detail: Record<string, unknown>, what: string, write: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
    const before = deps.mail();
    await prisma.$transaction(async (tx) => {
      await lock(tx);
      await write(tx);
      await platformAudit(tx, { actorId: actor.adminId, action, ip: req.ip, detail });
    });
    await defaults.changed();
    void tellOwners(actor, what, before).catch((err: unknown) => app.log.error({ err }, "Owners could not be emailed about a platform change"));
    return overview(true);
  };

  const numbers = (n: number, type: DefaultProviderType) => `${n} ${type === "messaging" ? "WhatsApp " : "phone "}number${n === 1 ? " uses" : "s use"}`;

  /**
   * Phone and WhatsApp numbers belong to one vendor account. Refuses a change that would leave numbers in use without theirs:
   * `next` is what would serve them afterwards (null: nothing would).
   */
  const keepNumbers = async (type: DefaultProviderType, row: Pick<Row, "id" | "providerId" | "credentialHints">, before: string | null, next: { account: string | null; whatsapp?: WhatsAppProvider; configuration?: Record<string, unknown> } | null) => {
    const { providerId } = row;
    const name = platformProviderMeta(type, providerId)?.name ?? providerId;
    const count = await inUse(type, row);
    if (count === 0) return;
    if (!next) throw httpError(409, `${numbers(count, type)} this ${name} account and would stop working. Move them first.`);
    if (before && next.account && before !== next.account) throw httpError(409, `${numbers(count, type)} the ${name} account set up now. A key of another account would stop them.`);
    if (providerId === "exotel" && next.configuration) {
      const listed = numbersOf(next.configuration);
      const rows = await prisma.phoneNumber.findMany({ where: { provider: providerId, connectionId: null }, select: { number: true } });
      const missing = rows.find((r) => !listed.has(exotelNumber(r.number)));
      if (missing) throw httpError(409, `${missing.number} is in use, so it must stay in the list of numbers`);
    }
    if (providerId === "meta_whatsapp" && next.whatsapp?.displayNumber) {
      // Meta's keys name no account: the new one must be able to read the numbers in use.
      // shortcut: the 20 oldest; all of them once there are more Meta accounts than one behind a key
      const channels = await prisma.employeeChannel.findMany({ where: { kind: "whatsapp" }, orderBy: { createdAt: "asc" }, select: { address: true, config: true } });
      const ours = channels.filter(({ config }) => ((c) => !c.connectionId && (c.provider ?? "meta") === "meta")(config as { connectionId?: string; provider?: string })).slice(0, 20);
      for (const { address } of ours)
        if (!(await next.whatsapp.displayNumber(address).catch(() => null))) throw httpError(409, `This Meta key cannot use WhatsApp number id ${address}, which an employee answers on`);
    }
  };

  /** The submitted provider, checked: its fields, what it costs, and which key it would use. */
  const submitted = async (type: DefaultProviderType, body: z.infer<typeof testDefaultProviderSchema>) => {
    if (!deps.secret) throw httpError(503, "AI_CREDENTIALS_KEY is not set on the server (32+ random characters), so keys cannot be stored");
    const meta = platformProviderMeta(type, body.providerId);
    if (!meta) throw httpError(400, type === "stt" && providerMeta(type, body.providerId) ? "This one only understands recordings, so phone calls would stop working. Choose one that works live." : `Unknown ${LABELS[type].toLowerCase()} provider`);
    const { configuration } = body;
    let credentials = nonEmpty(body.credentials);
    const place = placeOf(type, body.providerId, configuration);
    // The account itself, else one of the same vendor (another embedding model with the same key).
    const row =
      (await prisma.platformProvider.findUnique({ where: { type_place: { type, place } } })) ?? (await prisma.platformProvider.findFirst({ where: { type, providerId: body.providerId }, orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }] }));
    const keep = Object.keys(credentials).length === 0 && row?.providerId === body.providerId;
    if (keep) {
      const before = configOf(row);
      const moved = [...new Set([...Object.keys(before), ...Object.keys(configuration)])].find((k) => !KEEPS_KEY.has(k) && String(before[k] ?? "") !== String(configuration[k] ?? ""));
      if (moved) throw httpError(400, "Enter the key again: the saved one is only used with the address it was saved for");
      try {
        credentials = defaults.open(row);
      } catch (err) {
        throw httpError(400, (err as Error).message);
      }
    }
    const issues = checkFields(meta, credentials, configuration);
    if (type === "llm") {
      const model = textOf(configuration.defaultModel);
      if (!model) issues.push({ path: "configuration.defaultModel", message: "Choose the model" });
      // Without a price its use would be free. OpenRouter reports what each call cost.
      else if (issues.length === 0 && body.providerId !== "openrouter") {
        const known = priced(body.providerId, model, configuration);
        if (!known?.inputPricePerM || !known.outputPricePerM) issues.push({ path: "configuration.models", message: `Enter what ${model} costs you, or its use would be free` });
      }
    } else if (type === "telephony") {
      const perMinute = (defaults.current.prices ?? deps.env.meter.prices).callPerMinute;
      if (!perMinute) throw httpError(400, "Set the price of a phone call per minute under Prices first, or calls would be free");
    } else if (type === "messaging") {
      // Templates are charged at Meta's price for the country, or the one under Prices.
    } else if (typeof configuration.costPerUnit !== "number" || !(configuration.costPerUnit > 0) || configuration.costPerUnit > 1000)
      issues.push({ path: "configuration.costPerUnit", message: "Enter what it costs you, or its use would be free" });
    fieldIssues(issues);
    if (type !== "embedding") await assertPublicFields(type, body.providerId, configuration);
    const conn = defaults.connOf(credentials, configuration);
    if (type === "telephony" || type === "messaging") {
      const existing = row?.providerId === body.providerId ? row : null;
      let before = deps.env.accounts[`${type}/${body.providerId}`] || null;
      if (existing)
        try {
          before = accountOf(type, body.providerId, defaults.open(existing), configOf(existing));
        } catch {
          before = null; // unreadable since the server secret changed: entering the key again is the way out
        }
      await keepNumbers(type, existing ?? { id: "", providerId: body.providerId, credentialHints: {} }, before, {
        account: accountOf(type, body.providerId, credentials, configuration),
        configuration,
        ...(type === "messaging" && { whatsapp: defaults.whatsappOf(body.providerId, conn) }),
      });
    }
    return { meta, credentials, configuration, conn, place };
  };

  /** Asks the provider, then does once what customers will need: a key can be valid and the model, sender or bucket wrong. */
  const tryOut = async (type: DefaultProviderType, providerId: string, conn: Conn, actor: PlatformActor): Promise<DefaultProviderTest> => {
    const started = Date.now();
    const result: DefaultProviderTest =
      type === "embedding"
        ? { ok: true, auth: "ok", config: "ok", capabilities: ["embed"], latencyMs: 0, error: null, testedAt: new Date().toISOString() }
        : await testConnection(type, providerId, conn);
    if (!result.ok) return result;
    const signal = AbortSignal.timeout(30_000);
    const attempts: Partial<Record<DefaultProviderType, [string, () => Promise<void>]>> = {
      llm: [
        "The model did not answer",
        async () => {
          for await (const event of defaults.llmOf(providerId, conn).get().stream({ system: "Answer with one word.", messages: [{ role: "user", content: "Say OK." }], signal })) void event;
        },
      ],
      embedding: [
        "The model cannot be used",
        async () => {
          const [vector] = await defaults.embedderOf(providerId, conn).embed(["OK"], signal);
          if (vector?.length !== EMBEDDING_DIMENSIONS) throw new Error(`it gives ${vector?.length ?? 0} numbers per text, and the database stores ${EMBEDDING_DIMENSIONS}`);
        },
      ],
      // Sign-in emails go this way too, so the sender address must really work.
      email: [
        "The test email could not be sent",
        async () => {
          await registryEntry("email", providerId)!
            .build(conn)
            .send({ address: textOf(conn.configuration.from), to: actor.email, subject: "Test from AI Workforce", text: "This address can send email for the app. Nothing else is needed." });
        },
      ],
      storage: [
        "A test file could not be stored and read back",
        async () => {
          const storage = registryEntry("storage", providerId)!.build(conn);
          const key = `platform-test/${randomUUID()}`;
          await storage.put(key, Buffer.from("ok"), "text/plain");
          const back = (await storage.get(key)).toString();
          await storage.delete(key);
          if (back !== "ok") throw new Error("it came back different");
        },
      ],
    };
    const attempt = attempts[type];
    if (!attempt) return result;
    try {
      await attempt[1]();
      return { ...result, latencyMs: Date.now() - started };
    } catch (err) {
      const reason = redact(err instanceof Error ? err.message : String(err), conn.credentials);
      return { ...result, ok: false, config: "invalid", error: `${attempt[0]}: ${reason}`.slice(0, 500) };
    }
  };

  const limitTests = async (actor: PlatformActor) => {
    if ((await deps.count(`platform-test:${actor.adminId}`, 60_000)).count > TESTS_PER_MINUTE) throw httpError(429, "Too many tests. Wait a minute and try again.");
  };

  app.get("/platform/defaults", async (req): Promise<PlatformDefaults> => {
    const actor = await platformAdmin(req);
    await defaults.refresh();
    return overview(actor.role === "OWNER");
  });

  app.post("/platform/defaults/providers/:type/test", async (req): Promise<DefaultProviderTest> => {
    const actor = await platformOwner(req);
    const { type } = typeParams.parse(req.params);
    const body = testDefaultProviderSchema.parse(req.body);
    await limitTests(actor);
    const { conn } = await submitted(type, body);
    return tryOut(type, body.providerId, conn, actor);
  });

  app.put("/platform/defaults/providers/:type", async (req): Promise<PlatformDefaults> => {
    const actor = await platformOwner(req);
    const { type } = typeParams.parse(req.params);
    const { code, asDefault, ...body } = saveDefaultProviderSchema.parse(req.body);
    await limitTests(actor);
    const { meta, credentials, configuration, conn, place } = await submitted(type, body);
    // Every organization without its own provider depends on this one, so one that does not answer is never saved.
    const test = await tryOut(type, body.providerId, conn, actor);
    if (!test.ok) throw httpError(400, `Nothing was changed. ${meta.name} did not pass its test: ${test.error ?? "no answer"}`);
    await withCode(req, actor, code, keys());
    const before = defaults.current.rows.find((r) => r.type === type && r.isDefault);
    const stays = before?.place === place;
    const preparing = type === "embedding" && asDefault && !stays;
    const isDefault = !preparing && (asDefault || stays);
    const data = {
      providerId: body.providerId,
      encryptedCredentials: sealCredentials(credentials, deps.secret!),
      credentialHints: hintsOf(credentials),
      configuration: configuration as Prisma.InputJsonObject,
      updatedBy: actor.adminId,
      isDefault,
      preparing,
    };
    const model = textOf(configuration.defaultModel ?? configuration.model) || null;
    const name = `${meta.name}${model ? ` (${model})` : ""}`;
    const result = await saved(
      req,
      actor,
      "default_provider_changed",
      { type, before: before?.providerId ?? null, after: body.providerId, model, isDefault, keyReplaced: Object.keys(nonEmpty(body.credentials)).length > 0 },
      `${LABELS[type]}: ${name} ${preparing ? "becomes the default once every document is ready for it" : isDefault ? "is now the default" : "was saved, not as the default"}.`,
      async (tx) => {
        // The one before stays saved, so going back is one press.
        if (preparing) await tx.platformProvider.updateMany({ where: { type, preparing: true, place: { not: place } }, data: { preparing: false } });
        if (isDefault) await tx.platformProvider.updateMany({ where: { type, isDefault: true, place: { not: place } }, data: { isDefault: false } });
        await tx.platformProvider.upsert({ where: { type_place: { type, place } }, create: { type, place, ...data }, update: data });
      },
    );
    if (preparing) void defaults.prepareEmbeddings(deps.embedder);
    return result;
  });

  app.delete("/platform/defaults/providers/:type", async (req): Promise<PlatformDefaults> => {
    const actor = await platformOwner(req);
    const { type } = typeParams.parse(req.params);
    const { code, id } = removeDefaultProviderSchema.parse(req.body);
    const row = await prisma.platformProvider.findFirst({ where: { type, ...(id ? { id } : { isDefault: true }) } });
    if (!row) throw httpError(404, "Nothing is saved for this");
    if (type === "telephony" || type === "messaging") {
      if (row.isDefault && (await prisma.platformProvider.count({ where: { type } })) > 1) throw httpError(409, "Make another account the default first");
      const key = `${type}/${row.providerId}`;
      const env = type === "telephony" ? deps.env.telephony.some((p) => p.name === row.providerId) : deps.env.whatsapp.find((p) => `${p.name}_whatsapp` === row.providerId);
      let account: string | null = null;
      try {
        account = accountOf(type, row.providerId, defaults.open(row), configOf(row));
      } catch {
        // Unreadable: .env already serves its numbers.
      }
      await keepNumbers(type, row, account, env ? { account: deps.env.accounts[key] ?? null, ...(typeof env === "object" && { whatsapp: env }) } : null);
    }
    const files = type === "storage" ? await inUse(type, row) : 0;
    if (files > 0 && !row.isDefault) throw httpError(409, `${files} file${files === 1 ? " is" : "s are"} kept there. Remove it once they are deleted.`);
    await withCode(req, actor, code, keys());
    return saved(
      req,
      actor,
      "default_provider_removed",
      { type, before: row.providerId },
      `${LABELS[type]}: ${platformProviderMeta(type, row.providerId)?.name ?? row.providerId} ${row.preparing ? "will not become the default; its key stays saved." : "was removed."}${row.isDefault ? " The server's .env applies." : ""}`,
      // A bucket that holds files stays readable; only new files go elsewhere.
      (tx) => (files > 0 || row.preparing ? tx.platformProvider.updateMany({ where: { id: row.id }, data: { isDefault: false, preparing: false } }) : tx.platformProvider.deleteMany({ where: { id: row.id } })),
    );
  });

  app.put("/platform/defaults/prices", async (req): Promise<PlatformDefaults> => {
    const actor = await platformOwner(req);
    const { prices, code } = savePricesSchema.parse(req.body);
    await withCode(req, actor, code, keys());
    const data = { prices: prices ?? Prisma.DbNull, updatedBy: actor.adminId };
    return saved(
      req,
      actor,
      "prices_changed",
      { before: defaults.current.prices, after: prices },
      prices ? `Prices were changed. The markup is ${Math.round(prices.markup * 1000) / 10}%.` : "The saved prices were removed. The server's .env applies.",
      (tx) => tx.platformSettings.upsert({ where: { id: "app" }, create: data, update: data }),
    );
  });

  app.put("/platform/defaults/tax", async (req): Promise<PlatformDefaults> => {
    const actor = await platformOwner(req);
    const { tax, code } = saveTaxSchema.parse(req.body);
    await withCode(req, actor, code, keys());
    const data = { tax: tax ?? Prisma.DbNull, updatedBy: actor.adminId };
    return saved(
      req,
      actor,
      "tax_changed",
      { before: defaults.current.tax, after: tax },
      tax ? `GST is added to every wallet top-up, under GSTIN ${tax.gstin}.` : "GST is no longer added to wallet top-ups.",
      (tx) => tx.platformSettings.upsert({ where: { id: "app" }, create: data, update: data }),
    );
  });

  app.put("/platform/defaults/controls", async (req): Promise<PlatformDefaults> => {
    const actor = await platformOwner(req);
    const { code, ...after } = saveControlsSchema.parse(req.body);
    await withCode(req, actor, code, keys());
    const data = { ...after, updatedBy: actor.adminId };
    return saved(
      req,
      actor,
      "app_controls_changed",
      { before: defaults.current.controls, after },
      `Sign-ups are ${after.signupsOpen ? "open" : "closed"}. AI answers are ${after.aiPaused ? "paused for everyone" : "on"}.`,
      (tx) => tx.platformSettings.upsert({ where: { id: "app" }, create: data, update: data }),
    );
  });
}
