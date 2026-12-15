import { Readable } from "node:stream";
import { runTurn, type HandoffNotice, type HeldNotice, type SavedNotice } from "@workforce/agent-runtime";
import type { AIProvider, EmbeddingProvider, Route } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import type { MemoryService } from "@workforce/memory";
import { toolRegistry, type ToolExecutor } from "@workforce/tools";
import {
  EVALUATION_CHANNEL,
  sendMessageSchema,
  type ChatStreamEvent,
  type ConversationDetail,
  type ConversationSummary,
  type ConversationSummaryPage,
  type MessagePage,
  type NewMessages,
  type UsageLimiter,
  tooManyVariables,
  MAX_VARIABLES,
  type Variables,
} from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { cursorQuery, decodeCursor, keysetAfter, keysetPage, pagingContext } from "./cursor.ts";
import { configOf, employeeParams, within } from "./employees.ts";
import { detailQuery, messageWindow, newMessages, olderMessages } from "./messages.ts";

const conversationParams = employeeParams.extend({ conversationId: employeeParams.shape.id });

const toSummary = (c: { id: string; title: string; updatedAt: Date; status: ConversationSummary["status"] }): ConversationSummary => ({
  id: c.id,
  title: c.title,
  updatedAt: c.updatedAt.toISOString(),
  status: c.status,
});

const frame = (event: ChatStreamEvent) => `data: ${JSON.stringify(event)}\n\n`;

/**
 * Test chat for an AI employee. This file only authorizes the caller and turns the runtime's
 * events into a stream; the conversation itself is run and stored by `@workforce/agent-runtime`.
 */
export function conversationRoutes(
  app: FastifyInstance,
  authenticate: Authenticate,
  ai: {
    /** A provider bound to a route (tenant and task): the model router. */
    provider: (route: Route) => AIProvider;
    embedder: () => EmbeddingProvider;
    /** Customer memory for a tenant; extraction runs on the tenant's "memory" model. */
    memory: (scope: { organizationId: string; workspaceId: string }) => MemoryService;
    tools: ToolExecutor;
    timeoutMs: number;
    onHandoff?: (notice: HandoffNotice) => void;
    onHeld?: (notice: HeldNotice) => void;
    onSaved?: (notice: SavedNotice) => void;
    planLimits?: UsageLimiter;
  },
) {
  const { member, admin, inWorkspace } = guards(authenticate);
  const base = "/workspaces/:workspaceId/employees/:id";

  // One page of test chats, latest activity first (index on tenant, employee, updatedAt).
  app.get(`${base}/conversations`, async (req): Promise<ConversationSummaryPage> => {
    const { workspaceId, id } = employeeParams.parse(req.params);
    const { limit, cursor } = z.object(cursorQuery).parse(req.query);
    const scope = await inWorkspace(member(req), workspaceId);
    const context = pagingContext(scope.workspaceId, id);
    const after = decodeCursor(cursor, context, "date");
    const rows = await prisma.conversation.findMany({
      // Regression replays are listed on their run, not with the test chats.
      where: { employeeId: id, ...within(scope), channel: { not: EVALUATION_CHANNEL }, ...keysetAfter("updatedAt", after) },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });
    const { page, nextCursor } = keysetPage(rows, limit, (r) => r.updatedAt, context);
    return { data: page.map(toSummary), nextCursor };
  });

  /** The employee's conversation in the caller's workspace, else 404. */
  const testChat = async (req: Parameters<typeof member>[0]) => {
    const { workspaceId, id, conversationId } = conversationParams.parse(req.params);
    const scope = await inWorkspace(member(req), workspaceId);
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, employeeId: id, ...within(scope) },
      include: { customer: { select: { customer: { select: { externalId: true } } } } },
    });
    if (!conversation) throw httpError(404, "Conversation not found");
    return conversation;
  };

  // The newest messages; ?after= (the last newestCursor) makes it a poll: only the messages since then.
  app.get(`${base}/conversations/:conversationId`, async (req): Promise<ConversationDetail> => {
    const { after } = detailQuery.parse(req.query);
    const conversation = await testChat(req);
    const { window } = await messageWindow(conversation, after);
    return { ...toSummary(conversation), ...window, customer: conversation.customer?.customer.externalId ?? null };
  });

  // Earlier messages: ?cursor= from olderCursor, then each page's nextCursor.
  app.get(`${base}/conversations/:conversationId/messages`, async (req): Promise<MessagePage> => olderMessages(await testChat(req), req.query));
  // Messages after ?after=: catches up a poll that found more than one window of new messages.
  app.get(`${base}/conversations/:conversationId/messages/new`, async (req): Promise<NewMessages> => newMessages(await testChat(req), req.query));

  // Answers with server-sent events (`ChatStreamEvent`). Everything that can be refused is
  // refused before the stream opens, so a 4xx is still a normal JSON error.
  app.post(`${base}/messages`, async (req, reply) => {
    const { workspaceId, id } = employeeParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const { conversationId, message, customer: externalId, variables } = sendMessageSchema.parse(req.body);

    // Test chat talks to the latest version, published or not: that is what is being tested.
    const latest = await prisma.aiEmployeeVersion.findFirst({
      where: { employee: { id, ...within(scope) } },
      orderBy: { number: "desc" },
      include: {
        employee: {
          select: { status: true, knowledgeSources: { select: { sourceId: true } }, tools: { select: { tool: true, config: true } } },
        },
      },
    });
    if (!latest) throw httpError(404, "Employee not found");
    if (latest.employee.status === "ARCHIVED") throw httpError(409, "Restore this employee before testing it");
    // A conversation keeps the customer it started with.
    let customerId: string | undefined;
    if (conversationId) {
      const conversation = await prisma.conversation.findFirst({
        where: { id: conversationId, employeeId: id, ...within(scope) },
        select: { variables: true, customer: { select: { customerId: true } } },
      });
      if (!conversation) throw httpError(404, "Conversation not found");
      if (tooManyVariables(conversation.variables as Variables | null, variables)) throw httpError(400, `At most ${MAX_VARIABLES} variables per conversation`);
      customerId = conversation.customer?.customerId;
    }

    const sourceIds = latest.employee.knowledgeSources.map((k) => k.sourceId);
    // The model is only told about granted tools; the executor checks the grant again on every call.
    const toolSpecs = toolRegistry.specs(latest.employee.tools.map((t) => t.tool), Object.fromEntries(latest.employee.tools.map((t) => [t.tool, t.config])));
    let provider: AIProvider;
    let knowledge: { embedder: EmbeddingProvider; sourceIds: string[] } | undefined;
    try {
      provider = ai.provider({ organizationId: scope.organizationId, workspaceId: scope.workspaceId, employeeId: id, task: "chat" });
      // The embedder is only needed, and only has to be configured, when knowledge is attached.
      if (sourceIds.length > 0) knowledge = { embedder: ai.embedder(), sourceIds };
    } catch (err) {
      req.log.error(err, "AI provider is misconfigured");
      throw httpError(503, "The AI provider is not configured correctly on the server.");
    }

    const memory = ai.memory(scope);
    if (!conversationId && externalId) customerId = await memory.identify(scope, externalId);

    // Stop paying for a reply nobody will read when the browser goes away.
    const gone = new AbortController();
    reply.raw.on("close", () => gone.abort());

    const turn = runTurn({
      provider,
      organizationId: scope.organizationId,
      workspaceId: scope.workspaceId,
      employeeId: id,
      userId: scope.userId,
      employee: configOf(latest),
      employeeVersion: latest.number,
      conversationId,
      knowledge,
      customer: customerId
        ? { id: customerId, memory, onError: (err) => req.log.error(err, "Updating customer memory failed") }
        : undefined,
      tools: toolSpecs.length > 0 ? { executor: ai.tools, specs: toolSpecs } : undefined,
      channel: "test",
      userMessage: message,
      variables,
      timeoutMs: ai.timeoutMs,
      signal: gone.signal,
      onHandoff: ai.onHandoff,
      onHeld: ai.onHeld,
      onSaved: ai.onSaved,
      planLimits: ai.planLimits,
    });
    const events = async function* () {
      for await (const event of turn) {
        // Tool progress is for the web chat widget; the test chat shows tools on the saved reply.
        if (event.type === "tool") continue;
        if (event.type !== "error") yield frame(event);
        else {
          req.log.error({ err: event.cause, kind: event.kind }, "AI turn failed");
          yield frame({ type: "error", error: event.message });
        }
      }
    };
    return reply
      .header("content-type", "text/event-stream")
      .header("cache-control", "no-cache")
      .send(Readable.from(events()));
  });
}
