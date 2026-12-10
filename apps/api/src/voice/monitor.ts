// Live call monitoring: a member listens to a call in progress (both sides' audio and the transcript as it happens),
// takes it over in the browser or on a phone, and hands it back. The call's session runs on whichever API instance
// holds its media stream; the monitor talks to it through the call bus.
import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "@workforce/database";
import { ADMIN_ROLE } from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "../auth.ts";
import type { CallBus } from "./bus.ts";

/** How long a monitor ticket opens the socket for. */
const TICKET_MS = 60_000;
/** How often an open monitor tells the call it is still watched (the call stops publishing 25 s after the last). */
const WATCH_EVERY_MS = 10_000;
const E164 = /^\+[1-9]\d{6,14}$/;

const sign = (secret: string, callId: string, userId: string, exp: number, admin: boolean) =>
  createHmac("sha256", secret).update(`monitor:${callId}:${userId}:${exp}:${admin ? "admin" : "member"}`).digest("hex");

/** A ticket for one member to monitor one call until `exp` (ms since the epoch): `<userId>.<exp>.<1|0 admin>.<signature>`. */
export const monitorTicket = (secret: string, callId: string, userId: string, exp: number, admin = false) =>
  `${userId}.${exp}.${admin ? 1 : 0}.${sign(secret, callId, userId, exp, admin)}`;

/** The member a ticket was issued to and whether they are an admin, or null when it is forged, expired or for another call. */
function ticketUser(secret: string, callId: string, ticket: string) {
  const parts = ticket.split(".");
  if (parts.length < 4) return null;
  const signature = parts.pop()!;
  const admin = parts.pop() === "1";
  const exp = Number(parts.pop());
  const userId = parts.join(".");
  if (!Number.isFinite(exp) || exp <= Date.now()) return null;
  const expected = Buffer.from(sign(secret, callId, userId, exp, admin));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given) ? { userId, admin } : null;
}

const callParams = z.object({ workspaceId: z.string().min(1), callId: z.string().min(1) });
const message = z.union([
  z.object({ type: z.literal("take_over"), mode: z.literal("browser") }),
  z.object({ type: z.literal("take_over"), mode: z.literal("phone"), to: z.string().regex(E164) }),
  z.object({ type: z.literal("audio"), audio: z.string().max(64_000) }),
  z.object({ type: z.literal("hand_back") }),
]);

export function monitorRoutes(app: FastifyInstance, authenticate: Authenticate, voice: { publicUrl: string | null; secret: string | null }, bus: CallBus) {
  const { member, inWorkspace } = guards(authenticate);

  app.post("/workspaces/:workspaceId/calls/:callId/monitor", async (req) => {
    const { workspaceId, callId } = callParams.parse(req.params);
    const scope = await inWorkspace(member(req), workspaceId);
    if (!voice.publicUrl || !voice.secret) throw httpError(503, "Voice is not configured. Missing in .env: PUBLIC_URL");
    const call = await prisma.call.findFirst({ where: { id: callId, organizationId: scope.organizationId, workspaceId: scope.workspaceId }, select: { status: true } });
    if (!call) throw httpError(404, "Call not found");
    if (call.status !== "IN_PROGRESS") throw httpError(409, "This call is not in progress.");
    const ticket = monitorTicket(voice.secret, callId, scope.userId, Date.now() + TICKET_MS, scope.role === ADMIN_ROLE);
    return { url: `${voice.publicUrl.replace(/\/+$/, "").replace(/^http/, "ws")}/voice/monitor/${callId}?ticket=${encodeURIComponent(ticket)}` };
  });

  // The monitor's socket: the ticket is its only credential (browsers cannot send headers on a WebSocket).
  app.get("/voice/monitor/:callId", { websocket: true }, (socket, req) => {
    const { callId } = z.object({ callId: z.string() }).parse(req.params);
    const { ticket = "" } = z.object({ ticket: z.string().optional() }).parse(req.query);
    const holder = voice.secret ? ticketUser(voice.secret, callId, ticket) : null;
    if (!holder) return socket.close(4403, "Invalid or expired ticket");
    const { userId } = holder;

    let closed = false;
    /** This monitor's id (its session row): the call answers its commands by it. */
    let monitor: string | undefined;
    /** How this monitor holds the call, once the call accepted its take_over. */
    let taken: "browser" | "phone" | null = null;
    let heartbeat: NodeJS.Timeout | undefined;
    /** Whether the browser answered the last ping; one missed pong closes the socket (and hands the call back). */
    let alive = true;
    socket.on("pong", () => (alive = true));

    const send = (m: object) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(m));
    };
    const off = bus.onEvent(callId, (event) => {
      if (event.type === "state") {
        const mine = !!monitor && event.monitor === monitor;
        // Refusals are for the monitor that asked.
        if ((event.state === "taken" || event.state === "transfer_unavailable") && !mine) return;
        if (event.state === "supervisor" && mine) {
          taken = event.mode ?? null;
          prisma.callMonitorSession
            .update({ where: { id: monitor! }, data: { tookOver: true, mode: event.mode } })
            .catch((err: unknown) => req.log.error({ err, callId }, "Recording a takeover failed"));
        } else if (event.state === "ai" || event.state === "ended") taken = null;
        send({ type: "state", state: event.state, mode: event.mode, mine });
      } else send(event);
    });

    const session = prisma.call.findUnique({ where: { id: callId }, select: { organizationId: true, workspaceId: true, status: true } }).then(async (call) => {
      if (!call || call.status !== "IN_PROGRESS") {
        socket.close(4409, "The call is not in progress");
        return null;
      }
      const row = await prisma.callMonitorSession.create({ data: { organizationId: call.organizationId, workspaceId: call.workspaceId, callId, userId }, select: { id: true } });
      // Closed while the row was written: the close handler ends it.
      if (closed) return row;
      monitor = row.id;
      const watch = () => bus.command(callId, { type: "watch", monitor: row.id });
      watch();
      heartbeat = setInterval(() => {
        if (!alive) return socket.terminate();
        alive = false;
        socket.ping();
        watch();
      }, WATCH_EVERY_MS);
      return row;
    });

    const onMessage = (id: string, data: string) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }
      const m = message.safeParse(parsed);
      if (closed || !m.success) return;
      const msg = m.data;
      if (msg.type === "audio") {
        // Only the monitor holding the call in the browser talks on it (the call checks too).
        if (taken === "browser") bus.command(callId, { type: "supervisor_audio", monitor: id, audio: msg.audio });
      } else if (msg.type === "hand_back") bus.command(callId, { type: "hand_back", monitor: id });
      // Ringing a phone transfers the call to any number at the organization's cost: admins only.
      // The dashboard offers it to admins only; anything else asking is ignored.
      else if (msg.mode === "phone" && !holder.admin) return;
      else bus.command(callId, { type: "take_over", monitor: id, by: userId, mode: msg.mode, ...(msg.mode === "phone" && { to: msg.to }) });
    };
    // In order, once the session row exists.
    socket.on("message", (data) => {
      session
        .then((row) => row && onMessage(row.id, data.toString()))
        .catch((err: unknown) => req.log.error({ err, callId }, "Handling a monitor message failed"));
    });
    socket.on("close", () => {
      closed = true;
      clearInterval(heartbeat);
      off();
      if (taken && monitor) bus.command(callId, { type: "hand_back", monitor });
      session
        .then((row) => row && prisma.callMonitorSession.update({ where: { id: row.id }, data: { endedAt: new Date() } }))
        .catch((err: unknown) => req.log.error({ err, callId }, "Ending a monitor session failed"));
    });
  });
}
