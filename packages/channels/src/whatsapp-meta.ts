// WhatsApp through Meta's Cloud API (graph.facebook.com) directly: webhook verification and
// signatures, webhook payloads in the common model, sending with rate-limit retries, media downloads.
import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizeCustomerId } from "@workforce/shared";
import {
  ChannelError,
  errorText,
  countVariables,
  mediaMessage,
  readLimited,
  templateCategoryOf,
  templateComponents,
  withRetries,
  type DeliveryUpdate,
  type InboundMedia,
  type InboundMessage,
  type ProviderTemplate,
  type WhatsAppProvider,
} from "./types.ts";

type WaMedia = { id?: string; url?: string; mime_type?: string; caption?: string; filename?: string; voice?: boolean };
/** A WhatsApp message as Meta writes it. Telnyx passes the same object through as its webhook `body`. */
export type WaMessage = {
  from?: string;
  id?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  image?: WaMedia;
  audio?: WaMedia;
  video?: WaMedia;
  document?: WaMedia;
  sticker?: WaMedia;
  location?: { latitude?: number | string; longitude?: number | string; name?: string; address?: string };
  contacts?: { name?: { formatted_name?: string } }[];
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  button?: { text?: string };
};
type WaStatus = { id?: string; status?: string; errors?: { code?: number; title?: string; message?: string }[] };
type WaWebhook = {
  entry?: {
    changes?: {
      field?: string;
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: { wa_id?: string; profile?: { name?: string } }[];
        messages?: WaMessage[];
        statuses?: WaStatus[];
      };
    }[];
  }[];
};

const MEDIA_TYPES = ["image", "audio", "video", "document", "sticker"] as const;
/** Meta's messaging tiers as sends per rolling 24 hours. */
const TIERS: Record<string, number> = { TIER_250: 250, TIER_1K: 1000, TIER_10K: 10_000, TIER_100K: 100_000, TIER_UNLIMITED: 1_000_000 };
/** Error codes that mean "not sent, try again later": throughput and rate limits, a busy service. */
const RETRYABLE = new Set([4, 80007, 130429, 131016, 131056]);
/** What the codes an admin is likely to meet mean, in plain words. */
const MEANING: Record<number, string> = {
  190: "the access token is invalid or expired",
  130429: "the WhatsApp throughput limit was reached",
  131026: "the message could not be delivered; the number may not use WhatsApp",
  131047: "more than 24 hours have passed since the customer's last message, so WhatsApp only allows template messages",
  131056: "too many messages to this customer in a short time",
  132000: "the number of values does not match the template's placeholders",
  132001: "the template does not exist in this language or is not approved",
  132015: "the template is paused for low quality",
  132016: "the template is disabled",
};

/** The `X-Hub-Signature-256` header Meta sends: HMAC-SHA256 of the raw body with the app secret. */
export const metaSignature = (appSecret: string, rawBody: string) => `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * One WhatsApp message in the common model; null for what is not a customer message (reactions,
 * system notices). `id` overrides the message's own id (Telnyx deduplicates on its own).
 */
export function waMessageToInbound(m: WaMessage, address: string, name?: string, id = m.id): InboundMessage | null {
  if (!id || !m.from || m.type === "reaction" || m.type === "system") return null;
  const media: InboundMedia[] = [];
  let text = "";
  let unsupported: string | undefined;
  const type = m.type ?? "unknown";
  const file = (MEDIA_TYPES as readonly string[]).includes(type) ? m[type as (typeof MEDIA_TYPES)[number]] : undefined;
  if (m.type === "text") text = m.text?.body ?? "";
  else if (file?.id || file?.url) {
    media.push({
      kind: type,
      ...(file.id && { providerMediaId: file.id }),
      ...(file.url && { url: file.url }),
      mimeType: file.mime_type ?? "application/octet-stream",
      ...(file.caption && { caption: file.caption }),
      ...(file.filename && { filename: file.filename }),
      ...(file.voice && { voice: true }),
    });
    text = file.caption ?? "";
  } else if (m.type === "location" && m.location) {
    const { name: place, address: street, latitude, longitude } = m.location;
    text = `[Shared a location: ${[place, street].filter(Boolean).join(", ") || "unnamed"} (${latitude}, ${longitude})]`;
  } else if (m.type === "contacts") {
    text = `[Shared a contact: ${(m.contacts ?? []).map((c) => c.name?.formatted_name).filter(Boolean).join(", ")}]`;
  } else if (m.type === "interactive") {
    text = m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "";
  } else if (m.type === "button") {
    text = m.button?.text ?? "";
  } else unsupported = type;
  return {
    channel: "whatsapp",
    address,
    providerMessageId: id,
    from: normalizeCustomerId(m.from),
    name,
    text,
    media,
    unsupported,
    receivedAt: m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date(),
  };
}

export function metaWhatsApp(options: {
  accessToken: string;
  appSecret: string;
  /** Any string; the admin types the same one into Meta's webhook settings. */
  verifyToken: string;
  version?: string;
  graphUrl?: string;
  fetch?: typeof fetch;
  /** Sends refused for a rate limit are retried this many times in all. */
  retry?: { attempts: number; backoffMs: number };
}): WhatsAppProvider {
  const base = `${options.graphUrl ?? "https://graph.facebook.com"}/${options.version ?? "v26.0"}`;
  const http = options.fetch ?? fetch;
  const retry = options.retry ?? { attempts: 3, backoffMs: 1000 };
  const auth = { authorization: `Bearer ${options.accessToken}` };

  const graph = async (path: string, body?: object) => {
    let res: Response;
    try {
      res = await http(`${base}/${path}`, {
        method: body ? "POST" : "GET",
        headers: { ...auth, ...(body && { "content-type": "application/json" }) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      // Not retried: the request may have reached Meta, and a retry could send the message twice.
      throw new ChannelError(`WhatsApp could not be reached: ${errorText(err)}`);
    }
    const data = (await res.json().catch(() => null)) as { error?: { code?: number; message?: string; error_data?: { details?: string } } } | null;
    if (!res.ok) {
      const code = data?.error?.code;
      const detail = (code !== undefined && MEANING[code]) || data?.error?.error_data?.details || data?.error?.message || `HTTP ${res.status}`;
      throw new ChannelError(`WhatsApp refused${code !== undefined ? ` (${code})` : ""}: ${detail}`, res.status === 429 || RETRYABLE.has(code ?? -1));
    }
    return data as Record<string, unknown> | null;
  };

  return {
    kind: "whatsapp",
    name: "meta",
    ack: { contentType: "text/plain", body: "" },

    verifySubscription(query) {
      const token = query["hub.verify_token"];
      const ok = query["hub.mode"] === "subscribe" && typeof token === "string" && same(token, options.verifyToken);
      return ok && typeof query["hub.challenge"] === "string" ? query["hub.challenge"] : null;
    },

    parseWebhook({ rawBody, headers }) {
      const header = headers["x-hub-signature-256"];
      if (typeof header !== "string" || !same(header, metaSignature(options.appSecret, rawBody))) return null;
      let body: WaWebhook;
      try {
        body = JSON.parse(rawBody) as WaWebhook;
      } catch {
        return null;
      }
      const messages: InboundMessage[] = [];
      const statuses: DeliveryUpdate[] = [];
      for (const entry of body?.entry ?? [])
        for (const change of entry.changes ?? []) {
          const value = change.value;
          const address = value?.metadata?.phone_number_id;
          if (change.field !== "messages" || !value || !address) continue;
          const names = new Map((value.contacts ?? []).flatMap((c) => (c.wa_id && c.profile?.name ? [[c.wa_id, c.profile.name] as const] : [])));
          for (const m of value.messages ?? []) {
            const inbound = waMessageToInbound(m, address, names.get(m.from ?? ""));
            if (inbound) messages.push(inbound);
          }
          for (const s of value.statuses ?? []) {
            const status = s.status?.toUpperCase();
            if (!s.id || (status !== "SENT" && status !== "DELIVERED" && status !== "READ" && status !== "FAILED")) continue;
            const e = s.errors?.[0];
            const error = e && `WhatsApp error${e.code !== undefined ? ` ${e.code}` : ""}: ${(e.code !== undefined && MEANING[e.code]) || e.message || e.title}`;
            statuses.push({ providerMessageId: s.id, status, ...(error && { error }) });
          }
        }
      return { messages, statuses };
    },

    async send({ address, to, text, template, media }) {
      const { result, attempts } = await withRetries(retry, async () => {
        const data = await graph(`${address}/messages`, {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: to.replace(/^\+/, ""),
          ...(template
            ? { type: "template", template: { name: template.name, language: { code: template.language }, components: templateComponents(template.variables) } }
            : media
              ? mediaMessage(media, text)
              : { type: "text", text: { preview_url: false, body: text } }),
        });
        const id = (data?.messages as { id?: string }[] | undefined)?.[0]?.id;
        if (!id) throw new ChannelError("WhatsApp accepted the message but returned no id");
        return id;
      });
      return { providerMessageId: result, attempts };
    },

    // Templates live under the business account, which the phone number id does not reveal: without `wabaId` there is nothing to list.
    async listTemplates(_address, { wabaId } = {}) {
      if (!wabaId) return null;
      const out: ProviderTemplate[] = [];
      let path: string | undefined = `${encodeURIComponent(wabaId)}/message_templates?status=APPROVED&limit=100&fields=name,language,category,status,components`;
      for (let page = 0; path && page < 10; page++) {
        const data = (await graph(path)) as { data?: { name?: string; language?: string; category?: string; status?: string; components?: { type?: string; text?: string }[] }[]; paging?: { next?: string } } | null;
        for (const t of data?.data ?? []) {
          if (t.status !== "APPROVED" || !t.name || !t.language) continue;
          const body = t.components?.find((c) => c.type === "BODY")?.text ?? "";
          out.push({ name: t.name, language: t.language, category: templateCategoryOf(t.category), body, variables: countVariables(body) });
        }
        // Meta's next link is absolute; graph() wants the part after the version.
        path = data?.paging?.next?.split(/\/v[\d.]+\//)[1];
      }
      return out;
    },

    async messagingLimit(address) {
      const data = (await graph(`${encodeURIComponent(address)}?fields=messaging_limit_tier`)) as { messaging_limit_tier?: string } | null;
      return TIERS[data?.messaging_limit_tier ?? ""] ?? null;
    },

    async displayNumber(phoneNumberId) {
      const data = (await graph(`${encodeURIComponent(phoneNumberId)}?fields=display_phone_number`)) as { display_phone_number?: string } | null;
      return data?.display_phone_number ?? null;
    },

    /** Also shows the customer that the employee is typing. */
    async markRead(address, providerMessageId) {
      await graph(`${address}/messages`, { messaging_product: "whatsapp", status: "read", message_id: providerMessageId, typing_indicator: { type: "text" } });
    },

    // Body and password endpoint read from Meta's call-settings and SIP docs on 2026-12-14 (one SIP server per number, TLS, default port 5061).
    async enableCalling({ phoneNumberId, sipUri, enabled }) {
      const id = encodeURIComponent(phoneNumberId);
      if (!enabled) {
        await graph(`${id}/settings`, { calling: { status: "DISABLED", sip: { status: "DISABLED" } } });
        return { sipPassword: null };
      }
      const host = sipUri.replace(/^sips?:/i, "").split("@").pop()!.split(/[;?]/)[0]!;
      const [hostname = "", port] = host.split(":");
      await graph(`${id}/settings`, { calling: { status: "ENABLED", sip: { status: "ENABLED", servers: [{ hostname, port: Number(port) || 5061 }] } } });
      const data = (await graph(`${id}/settings?include_sip_credentials=true`)) as { calling?: { sip?: { servers?: { sip_user_password?: string }[] } } } | null;
      const sipPassword = data?.calling?.sip?.servers?.[0]?.sip_user_password;
      if (!sipPassword || sipPassword === "[REDACTED]") throw new ChannelError("Meta enabled calling but did not return the SIP password (the app needs whatsapp_business_management Advanced access)");
      return { sipPassword };
    },

    async downloadMedia(media, _address, maxBytes) {
      if (!media.providerMediaId) throw new ChannelError("The file has no media id");
      const meta = (await graph(encodeURIComponent(media.providerMediaId))) as { url?: string; mime_type?: string; file_size?: number | string } | null;
      if (!meta?.url?.startsWith("https://")) throw new ChannelError("WhatsApp gave no download address for the file");
      if (Number(meta.file_size ?? 0) > maxBytes) throw new ChannelError(`The file is larger than ${maxBytes / 1024 / 1024} MB`);
      const res = await http(meta.url, { headers: auth, signal: AbortSignal.timeout(30_000) }).catch((err: unknown) => {
        throw new ChannelError(`The file could not be downloaded: ${errorText(err)}`);
      });
      if (!res.ok) throw new ChannelError(`The file could not be downloaded (HTTP ${res.status})`);
      return { data: await readLimited(res, maxBytes), mimeType: meta.mime_type ?? "application/octet-stream" };
    },
  };
}

/** From `META_WHATSAPP_ACCESS_TOKEN`, `META_APP_SECRET` and `META_WHATSAPP_VERIFY_TOKEN`; null when any is missing. */
export function metaWhatsAppFromEnv(env: Record<string, string | undefined> = process.env) {
  if (!env.META_WHATSAPP_ACCESS_TOKEN || !env.META_APP_SECRET || !env.META_WHATSAPP_VERIFY_TOKEN) return null;
  return metaWhatsApp({
    accessToken: env.META_WHATSAPP_ACCESS_TOKEN,
    appSecret: env.META_APP_SECRET,
    verifyToken: env.META_WHATSAPP_VERIFY_TOKEN,
    version: env.META_GRAPH_VERSION || undefined,
  });
}
