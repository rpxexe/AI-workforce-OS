// The broadcast sweep (every minute): sends the next recipients of each sending broadcast, within the number's Meta
// tier per rolling 24 hours (all its broadcasts together). Recipients are claimed under a lock on the channel, so two
// sweeps or instances never send one twice nor go past the limit. Quality or rate errors (Meta's, Twilio's) pause the broadcast.
import type { WhatsAppTemplateSend } from "@workforce/channels";
import { prisma, type Prisma } from "@workforce/database";
import { BROADCAST_PAUSE_CODES, type BroadcastMapping, type BroadcastTemplate, type TemplateCategory, type UsageLimiter } from "@workforce/shared";
import { invalidNumbersIn } from "./call-lists.ts";
import type { ChannelRow, ChannelService } from "./channels/service.ts";
import { optedOut } from "./opt-outs.ts";
import { SUSPENDED_MESSAGE, suspended } from "./suspension.ts";

/** Recipients one broadcast sends per tick at most. */
const PER_TICK = 80;
const STALE_CLAIM_MS = 10 * 60_000;
/** Statuses that never count toward the tier limit: everything else claimed in the last 24 h does, failures included (they may have gone out). */
const NOT_SENT = ["QUEUED", "SKIPPED"];
const RANK: Record<string, number> = { SENT: 1, DELIVERED: 2, READ: 3, REPLIED: 4 };

export type BroadcastSend = (
  channel: ChannelRow,
  to: string,
  text: string,
  template: WhatsAppTemplateSend,
  ctx: { broadcastId: string; recipientId: string; category: TemplateCategory },
) => Promise<{ error: string | null; channelMessageId: string | null; code: string | null }>;
type Log = { error: (obj: unknown, msg: string) => void; warn?: (obj: unknown, msg: string) => void };

/** Twilio's WhatsApp codes that pause like Meta's: 63018 (rate limit) and 63049 (Meta chose not to deliver: quality). */
const TWILIO_PAUSE_CODES = ["63018", "63049"];
/**
 * The provider's error code in a send error or receipt: Meta's ("WhatsApp refused (131048): ..."), or Twilio's
 * ("Twilio error 63018: ..."), if any. Telnyx passes Meta's codes through ("Telnyx error 131048: ...").
 * shortcut: Telnyx's own rate and quality codes are not mapped (not verified); confirm them against live errors.
 */
export const codeOf = (error: string | null) => error?.match(/\b(1\d{5})\b/)?.[1] ?? error?.match(/^Twilio error (\d{5})\b/)?.[1] ?? null;
export const pauses = (code: string | null) => code !== null && (BROADCAST_PAUSE_CODES.includes(code) || TWILIO_PAUSE_CODES.includes(code));

/** `send` on the channel service, with the logged ChannelMessage and Meta's error code. */
export function channelSend(service: Pick<ChannelService, "send">, identify: (scope: { organizationId: string; workspaceId: string }, phone: string) => Promise<string>): BroadcastSend {
  return async (channel, to, text, template, { category }) => {
    const scope = { organizationId: channel.organizationId, workspaceId: channel.workspaceId };
    const startedAt = Date.now();
    const customerId = await identify(scope, to);
    let channelMessageId: string | null = null;
    const error = await service.send(channel, to, text, { customerId, template, templateCategory: category, startedAt, onRecorded: (id) => (channelMessageId = id) });
    return { error, channelMessageId, code: codeOf(error) };
  };
}

/** The template's values for one recipient: a column of its row, or fixed text, in order. */
export const fill = (mapping: BroadcastMapping, data: Record<string, string>) => mapping.map((m) => ("column" in m ? (data[m.column] ?? "") : m.text));

const pause = (id: string, pauseReason: string) => prisma.broadcast.updateMany({ where: { id, status: "SENDING" }, data: { status: "PAUSED", pauseReason } });

export async function runBroadcasts(send: BroadcastSend, log: Log, { now = new Date(), planLimits }: { now?: Date; planLimits?: UsageLimiter } = {}): Promise<{ sent: number }> {
  let sent = 0;
  // A sweep that died mid-send leaves its claims behind; they may have gone out, so they are not sent again.
  await prisma.broadcastRecipient.updateMany({
    where: { status: "SENDING", sentAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) } },
    data: { status: "FAILED", error: "Stopped while sending" },
  });
  const broadcasts = await prisma.broadcast.findMany({ where: { status: "SENDING" }, orderBy: { createdAt: "asc" } });
  for (const b of broadcasts) {
    try {
      const channel = await prisma.employeeChannel.findUnique({ where: { employeeId_kind: { employeeId: b.employeeId, kind: "whatsapp" } } });
      if (!channel) {
        await pause(b.id, "The employee no longer has a WhatsApp number");
        continue;
      }
      if (!channel.enabled) {
        await pause(b.id, "The WhatsApp channel is turned off");
        continue;
      }
      // Like call lists: a suspended organization, or one past its plan's AI usage, stops sending (and being billed).
      const refused = (await suspended(b.organizationId)) ? SUSPENDED_MESSAGE : await planLimits?.(b.organizationId, ["aiUsageUsd"]);
      if (refused) {
        await pause(b.id, refused);
        continue;
      }
      const dayAgo = new Date(now.getTime() - 86_400_000);
      const claimed = await prisma.$transaction(async (tx) => {
        // One claimer per number at a time: the count and the claim must see each other's sends.
        await tx.$executeRaw`SELECT 1 FROM "EmployeeChannel" WHERE id = ${channel.id} FOR UPDATE`;
        if ((await tx.broadcast.count({ where: { id: b.id, status: "SENDING" } })) === 0) return [];
        const used = await tx.broadcastRecipient.count({ where: { broadcast: { employeeId: b.employeeId }, status: { notIn: NOT_SENT }, sentAt: { gte: dayAgo } } });
        const limit = Math.min(PER_TICK, b.dailyLimit - used);
        if (limit <= 0) return [];
        // ARRAY, not IN: with IN, Postgres may run the subquery once per row and claim more than the limit.
        return tx.$queryRaw<{ id: string; phone: string; data: Prisma.JsonValue }[]>`
          UPDATE "BroadcastRecipient" SET status = 'SENDING', "sentAt" = ${now}
          WHERE id = ANY(ARRAY(SELECT id FROM "BroadcastRecipient" WHERE "broadcastId" = ${b.id} AND status = 'QUEUED' ORDER BY id LIMIT ${limit} FOR UPDATE SKIP LOCKED))
          RETURNING id, phone, data`;
      });

      const template = b.template as BroadcastTemplate;
      const mapping = b.mapping as BroadcastMapping;
      const invalid = await invalidNumbersIn(b.organizationId, claimed.map((r) => r.phone));
      const requeue = (ids: string[]) => prisma.broadcastRecipient.updateMany({ where: { id: { in: ids }, status: "SENDING" }, data: { status: "QUEUED", sentAt: null } });
      for (const [i, r] of claimed.entries()) {
        try {
          // Paused or canceled meanwhile (a person, or a failed-delivery receipt with a quality error).
          if ((await prisma.broadcast.count({ where: { id: b.id, status: "SENDING" } })) === 0) {
            await requeue(claimed.slice(i).map((c) => c.id));
            break;
          }
          const skipReason = invalid.has(r.phone) ? "invalid_number" : (await optedOut(b.organizationId, r.phone, "whatsapp")) ? "opted_out" : null;
          if (skipReason) {
            await prisma.broadcastRecipient.update({ where: { id: r.id }, data: { status: "SKIPPED", skipReason, sentAt: null } });
            continue;
          }
          const variables = fill(mapping, (r.data ?? {}) as Record<string, string>);
          const text = `${template.name}${variables.length > 0 ? `: ${variables.join(" | ")}` : ""}`;
          const result = await send(channel, r.phone, text, { name: template.name, language: template.language, variables, contentSid: template.contentSid }, { broadcastId: b.id, recipientId: r.id, category: template.category });
          if (!result.error) {
            await prisma.broadcastRecipient.update({ where: { id: r.id }, data: { status: "SENT", channelMessageId: result.channelMessageId } });
            sent++;
            continue;
          }
          await prisma.broadcastRecipient.update({ where: { id: r.id }, data: { status: "FAILED", error: result.error, channelMessageId: result.channelMessageId } });
          if (pauses(result.code ?? codeOf(result.error))) {
            await pause(b.id, `WhatsApp reported a quality or rate problem: ${result.error}`);
            await requeue(claimed.slice(i + 1).map((c) => c.id));
            log.warn?.({ broadcastId: b.id, code: result.code }, "Broadcast paused");
            break;
          }
        } catch (err) {
          // The row in hand may have gone out: the reaper fails it. The rest were never tried and go back in the queue.
          await requeue(claimed.slice(i + 1).map((c) => c.id)).catch(() => {});
          log.error({ err, broadcastId: b.id, recipientId: r.id }, "Broadcast send failed");
          break;
        }
      }

      const open = await prisma.broadcastRecipient.count({ where: { broadcastId: b.id, status: { in: ["QUEUED", "SENDING"] } } });
      if (open === 0) await prisma.broadcast.updateMany({ where: { id: b.id, status: "SENDING" }, data: { status: "DONE", finishedAt: now } });
    } catch (err) {
      log.error({ err, broadcastId: b.id }, "Broadcast sweep failed");
    }
  }
  return { sent };
}

/** An inbound WhatsApp message: the customer's latest broadcast from this employee counts as replied. */
export async function broadcastReplied(channel: ChannelRow, phone: string) {
  const latest = await prisma.broadcastRecipient.findFirst({
    where: { organizationId: channel.organizationId, phone, status: { in: ["SENT", "DELIVERED", "READ"] }, broadcast: { employeeId: channel.employeeId } },
    orderBy: { sentAt: "desc" },
    select: { id: true },
  });
  if (latest) await prisma.broadcastRecipient.updateMany({ where: { id: latest.id, status: { in: ["SENT", "DELIVERED", "READ"] } }, data: { status: "REPLIED" } });
}

/** A delivery receipt for broadcast sends: states move forward only; a failure with a quality error pauses the broadcast. */
export async function broadcastDelivery(channelMessageIds: string[], status: string, error: string | null) {
  if (channelMessageIds.length === 0) return;
  const where = { channelMessageId: { in: channelMessageIds } };
  if (status === "FAILED") {
    await prisma.broadcastRecipient.updateMany({ where: { ...where, status: { in: ["SENT", "DELIVERED", "READ"] } }, data: { status: "FAILED", error: error ?? "Delivery failed" } });
    if (pauses(codeOf(error))) {
      const rows = await prisma.broadcastRecipient.findMany({ where, select: { broadcastId: true } });
      for (const r of rows) await pause(r.broadcastId, `WhatsApp reported a quality or rate problem: ${error}`);
    }
    return;
  }
  const rank = RANK[status] ?? 0;
  const lower = Object.keys(RANK).filter((s) => RANK[s]! < rank);
  if (lower.length > 0) await prisma.broadcastRecipient.updateMany({ where: { ...where, status: { in: lower } }, data: { status } });
}
