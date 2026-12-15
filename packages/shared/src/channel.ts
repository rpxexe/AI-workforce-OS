// Channels: where customers reach an AI employee. Every channel turns its messages into the same
// conversation model and answers through the same agent runtime.
import { z } from "zod";
import { pagingQuery, type CursorPage } from "./paging.ts";
import { TOOL_NAMES, type ToolName } from "./tool.ts";
import { e164 } from "./voice.ts";

const connectionId = z.string().min(1).optional();
/** Twilio and Telnyx numbers: broadcast sends allowed per rolling 24 hours (Meta numbers read their tier from Meta); unset: 250. */
const broadcastDailyLimit = z.number().int().min(1).max(1_000_000).optional();

export const CHANNEL_KINDS = ["web_chat", "whatsapp", "email", "sms", "voice"] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

/** Channels set up on the employee's Channels card. Voice is set up with phone numbers. */
export const MESSAGING_CHANNELS = ["web_chat", "whatsapp", "email", "sms"] as const;
export type MessagingChannel = (typeof MESSAGING_CHANNELS)[number];

/** What each channel can carry. Replies longer than `maxChars` are split into several messages. */
export const CHANNEL_CAPABILITIES: Record<ChannelKind, { label: string; maxChars: number | null; inboundMedia: boolean }> = {
  web_chat: { label: "Web chat", maxChars: null, inboundMedia: false },
  whatsapp: { label: "WhatsApp", maxChars: 4096, inboundMedia: true },
  // shortcut: email attachments are ignored; read them like WhatsApp documents when an email provider is chosen
  email: { label: "Email", maxChars: null, inboundMedia: false },
  sms: { label: "SMS", maxChars: 1600, inboundMedia: false },
  voice: { label: "Phone", maxChars: null, inboundMedia: false },
};

/** Telephony providers whose adapters send and receive SMS, by their name in webhook paths (SignalWire runs through the Twilio adapter). */
export const SMS_PROVIDERS = ["twilio", "signalwire", "telnyx", "plivo", "exotel"] as const;

/** Who carries an employee's WhatsApp number. Several can be configured at once; each number uses one. */
export const WHATSAPP_PROVIDERS = ["meta", "twilio", "telnyx"] as const;
export type WhatsAppProviderName = (typeof WHATSAPP_PROVIDERS)[number];
export const WHATSAPP_PROVIDER_LABELS: Record<WhatsAppProviderName, string> = { meta: "Meta (Cloud API)", twilio: "Twilio", telnyx: "Telnyx" };

/** Meta's SIP domain: user-initiated WhatsApp calls carry the caller as sip:+<number>@wa.meta.vc (read 2026-12-14). */
export const WHATSAPP_SIP_HOST = "wa.meta.vc";
/** True when a SIP From value (bare URI or `"name" <uri>`) is a WhatsApp user at Meta's SIP host. */
export const isWhatsAppSip = (from: string) => {
  const uri = from.match(/<([^>]+)>/)?.[1] ?? from;
  return /^sips?:/i.test(uri) && uri.split("@")[1]?.split(/[;?:>]/)[0]?.toLowerCase() === WHATSAPP_SIP_HOST;
};

export const DEFAULT_CHAT_GREETING = "Hi! How can I help you today?";

const ORIGIN = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/;

/** Chat button icons; the SVGs are in apps/api/src/channels/widget.js and the dashboard's widget-customize.tsx. */
export const WIDGET_ICONS = ["chat", "bubble", "chats", "help", "headset", "bot"] as const;
/** "right" / "left" are the bottom corners. */
export const WIDGET_POSITIONS = ["right", "left", "top-right", "top-left"] as const;
/** Chat panel sizes (width x height): compact 340x480, standard 380x600, large 440x720; see widget.js. */
export const WIDGET_SIZES = ["compact", "standard", "large"] as const;
const hex = z.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/, "Use a #rrggbb color").optional();

/** How the web chat widget looks. Read publicly by the widget, so nothing secret. Unset = the widget's default. */
export const widgetAppearanceSchema = z.object({
  theme: z.enum(["auto", "light", "dark"]).optional(),
  /** Accent: chat button, send button, focus ring. */
  color: hex,
  /** Panel background and text, and the visitor's message bubble; unset follows the theme. */
  background: hex,
  text: hex,
  bubble: hex,
  /** Unread badge on the chat button; unset = red. */
  badge: hex,
  /** First visit of a session: the button arrives as an "Ask <title>" pill, then folds into the icon. */
  intro: z.boolean().optional(),
  introText: z.string().trim().max(40).optional(),
  position: z.enum(WIDGET_POSITIONS).optional(),
  icon: z.enum(WIDGET_ICONS).optional(),
  /** Header title; unset = the employee's name. */
  title: z.string().trim().max(60).optional(),
  /** Shown in the header and on the chat button instead of the icon. */
  logoUrl: z.string().trim().max(500).regex(/^https:\/\//, "Use an https:// image address").optional(),
  size: z.enum(WIDGET_SIZES).optional(),
  /** Starter questions under the greeting. */
  suggestions: z.array(z.string().trim().min(1).max(120)).max(4).optional(),
});
export type WidgetAppearance = z.infer<typeof widgetAppearanceSchema>;

/** The settings of each channel, validated when an admin saves them. */
export const channelConfigSchemas = {
  web_chat: z.object({
    greeting: z.string().trim().min(1).max(300).default(DEFAULT_CHAT_GREETING),
    /** Websites allowed to show the widget. The API's own preview page is always allowed. */
    allowedOrigins: z
      .array(z.string().trim().toLowerCase().overwrite((s) => s.replace(/\/+$/, "")).regex(ORIGIN, "Enter an origin such as https://www.example.com"))
      .max(20)
      .default([]),
    /** Only visitors the website vouches for (customer + hash) may chat. */
    requireIdentity: z.boolean().default(false),
    /** Visitors may talk to the employee by voice from the widget (a browser call). */
    calls: z.boolean().default(false),
    appearance: widgetAppearanceSchema.default({}),
  }),
  // Settings saved before providers existed have no `provider`: they are Meta's.
  // `connectionId` (Phase 14): the organization's messaging connection carrying the number; absent = the platform's account.
  whatsapp: z.preprocess(
    (v) => (v && typeof v === "object" && !("provider" in v) ? { ...v, provider: "meta" } : v),
    z.discriminatedUnion("provider", [
      z.object({
        provider: z.literal("meta"),
        /** Meta's "Phone number ID" for the business number (not the number itself). */
        phoneNumberId: z.string().trim().regex(/^\d{5,30}$/, "Copy the Phone number ID from Meta (digits only)"),
        displayNumber: e164.optional(),
        /** The WhatsApp Business Account id: Meta lists message templates under it (broadcasts). */
        wabaId: z.string().trim().regex(/^\d{5,30}$/, "Digits only").optional(),
        connectionId,
        /** Calls from WhatsApp over SIP: Meta sends them to the Twilio or Telnyx SIP endpoint of `phoneNumberId` (a PhoneNumber row, whose employee answers). */
        calling: z.object({ enabled: z.boolean(), sipProvider: z.enum(["twilio", "telnyx"]), phoneNumberId: z.string().min(1) }).optional(),
      }),
      /** Twilio and Telnyx route by the WhatsApp number itself. */
      z.object({ provider: z.literal("twilio"), number: e164, connectionId, broadcastDailyLimit }),
      z.object({ provider: z.literal("telnyx"), number: e164, connectionId, broadcastDailyLimit }),
    ]),
  ),
  email: z.object({ address: z.string().trim().toLowerCase().pipe(z.email("Enter an email address")) }),
  /** One of the workspace's phone numbers (its PhoneNumber id); the channel's address is the number itself. `dlt`: India's template registration. */
  sms: z.object({
    phoneNumberId: z.string().min(1),
    dlt: z.object({ entityId: z.string().trim().min(1), templateId: z.string().trim().min(1) }).optional(),
  }),
} satisfies Record<MessagingChannel, z.ZodType>;
export type ChannelConfigs = { [K in MessagingChannel]: z.infer<(typeof channelConfigSchemas)[K]> };

/** Body of `PUT .../employees/:id/channels/:kind`; `config` is checked against the kind's schema. */
export const setChannelSchema = z.object({
  enabled: z.boolean().default(true),
  /** Tools the employee may use on this channel; null means every tool it is granted. */
  allowedTools: z.array(z.enum(TOOL_NAMES)).max(TOOL_NAMES.length).nullable().default(null),
  config: z.record(z.string(), z.unknown()).default({}),
});
export type SetChannel = z.infer<typeof setChannelSchema>;

/** Body of `POST /chat/:key/session`, sent by the widget. */
export const chatSessionSchema = z.object({
  /** The browser's anonymous id, kept in localStorage; a new one is issued when absent. */
  visitorId: z.uuid().optional(),
  /** Who the website says the visitor is (phone or email), with `customerHash` = HMAC-SHA256(identity secret, customer) in hex. */
  customer: z.string().trim().min(3).max(200).optional(),
  customerHash: z.string().trim().toLowerCase().regex(/^[0-9a-f]{64}$/).optional(),
});

export const chatMessageSchema = z.object({ message: z.string().trim().min(1).max(4000) });

/**
 * How a customer is known across channels: phone numbers as +digits (what callers and WhatsApp
 * give), emails in lower case. The same person on two channels then finds the same memory.
 */
export function normalizeCustomerId(raw: string) {
  const value = raw.trim();
  if (value.includes("@")) return value.toLowerCase();
  if (/^\+?[\d\s().-]{7,25}$/.test(value)) return `+${value.replace(/\D/g, "")}`;
  return value;
}

export const listChannelMessagesQuery = z.object({
  employeeId: z.string().min(1).optional(),
  customerId: z.string().min(1).optional(),
  conversationId: z.string().min(1).optional(),
  channel: z.enum(CHANNEL_KINDS).optional(),
  /** Only messages not answered or not delivered (FAILED, REJECTED). */
  problems: z.literal("true").optional(),
  ...pagingQuery,
});

// ---- API responses (dates are ISO strings) ----

/** One page of the channel log, newest first. */
export type ChannelMessagePage = CursorPage<ChannelMessageRecord>;

export type EmployeeChannelInfo = {
  kind: MessagingChannel;
  enabled: boolean;
  allowedTools: ToolName[] | null;
  config: Record<string, unknown>;
  /** What routes messages here: the widget key, the WhatsApp number (Meta: its phone number id), or the email address. */
  address: string;
  /** Admins only. Web chat: signs visitor identities. Email: part of the inbound webhook URL. */
  secret: string | null;
  /** Web chat: the widget script. WhatsApp: the webhook to give Meta. Email: the inbound webhook. SMS: the incoming-SMS webhook (admins only). */
  url: string | null;
  /** Web chat: a page on the API that shows the widget, for trying it. */
  previewUrl: string | null;
  updatedAt: string;
  /** Only in the save response: what could not be done automatically (SMS: pointing the number at us). */
  warning?: string;
  /** Only in the save response that turned WhatsApp calling on: the SIP login Meta made, to put in the Twilio/Telnyx credential list. Shown once. */
  sipCredentials?: { username: string; password: string };
};

/** `GET .../employees/:id/channels`. */
export type EmployeeChannels = {
  channels: EmployeeChannelInfo[];
  /** The WhatsApp providers the server has credentials for; numbers can be saved either way. */
  whatsappProviders: WhatsAppProviderName[];
  /** The email provider that delivers replies; null means test mode (replies are logged, not delivered). */
  emailProvider: "resend" | null;
  /** Where to point Resend's webhook (received mail and delivery events), when Resend is configured. */
  emailWebhookUrl: string | null;
};

export type ChannelMessageStatus =
  | "RECEIVED" // inbound, being answered
  | "HELD" // inbound, kept for the human handling the conversation: the AI did not answer
  | "ANSWERED"
  | "REJECTED" // inbound, deliberately not answered (see error)
  | "PENDING" // outbound, being sent
  | "SENT"
  | "DELIVERED"
  | "READ"
  | "FAILED";

export type ChannelMedia = { kind: string; mimeType: string; filename?: string; caption?: string; sizeBytes?: number; note?: string };

/** One message in or out of a channel: the audit log. */
export type ChannelMessageRecord = {
  id: string;
  channel: ChannelKind;
  direction: "INBOUND" | "OUTBOUND";
  status: ChannelMessageStatus;
  employeeId: string;
  customerId: string | null;
  conversationId: string | null;
  providerMessageId: string | null;
  from: string | null;
  to: string | null;
  text: string;
  media: ChannelMedia[];
  error: string | null;
  attempts: number;
  /** Outbound: from receiving the customer's message to handing the reply to the channel. */
  latencyMs: number | null;
  createdAt: string;
  updatedAt: string;
};

/**
 * Body of the inbound email webhook (`POST /hooks/email/:channelId/:token`): the fields every
 * inbound-email service gives, in our names. `from` may be "Name <address>".
 */
export const inboundEmailSchema = z.object({
  from: z.string().trim().min(3).max(320),
  subject: z.string().trim().max(500).default(""),
  text: z.string().max(100_000),
  messageId: z.string().trim().min(1).max(500),
  inReplyTo: z.string().trim().max(500).optional(),
});
export type InboundEmail = z.infer<typeof inboundEmailSchema>;
