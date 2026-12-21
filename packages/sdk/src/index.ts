// The TypeScript SDK for the AI Workforce public API (/v1). No dependencies: fetch and Web Crypto only, so it runs on
// Node 18+, Deno, Bun, edge runtimes and browsers (keys belong on servers, though). Types are generated from the API's
// contract into ./types.ts.
//
//   const wf = createClient({ apiKey: process.env.WORKFORCE_API_KEY!, baseUrl: "https://api.example.com" });
//   const { reply } = await wf.employees.sendMessage(employeeId, { message: "Hi", customer: "rahul@example.com" });
//   for await (const event of wf.employees.streamMessage(employeeId, { message: "Hi" })) if (event.type === "text") process.stdout.write(event.text);
//   for await (const c of wf.paginate(wf.conversations.list, { employeeId })) console.log(c.title);
import type * as T from "./types.ts";

export type * from "./types.ts";

export type ClientOptions = {
  /** An API key from Settings > API Keys (`wfk_...`). */
  apiKey: string;
  /** The API's address; default http://localhost:4000. */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Retries after a network error, 429 or 5xx (reads, and writes that carry an idempotency key). Default 2. */
  maxRetries?: number;
};

export class WorkforceError extends Error {
  status: number;
  type: string;
  issues: { path: string; message: string }[];
  requestId: string | null;

  constructor(status: number, body: Partial<T.PublicErrorBody> | null, requestId: string | null) {
    super(body?.error?.message ?? `HTTP ${status}`);
    this.name = "WorkforceError";
    this.status = status;
    this.type = body?.error?.type ?? "server_error";
    this.issues = body?.error?.issues ?? [];
    this.requestId = requestId;
  }
}

type Page<Item> = { data: Item[]; nextCursor: string | null };
export type RequestOptions = { idempotencyKey?: string; signal?: AbortSignal };
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
type Init = { query?: object; body?: unknown; idempotent?: boolean } & RequestOptions;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Waits as the server asks (Retry-After) or backs off: 0.5 s, 1 s, 2 s... */
const backoff = (attempt: number, res?: Response) => {
  const after = Number(res?.headers.get("retry-after"));
  return sleep(after > 0 ? Math.min(after, 60) * 1000 : 500 * 2 ** attempt);
};

const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

export function createClient(options: ClientOptions) {
  const base = (options.baseUrl ?? "http://localhost:4000").replace(/\/+$/, "");
  const doFetch = options.fetch ?? globalThis.fetch;
  const maxRetries = options.maxRetries ?? 2;

  /** Sends one request, retrying what is safe to retry; returns the successful response. */
  async function send(method: Method, path: string, init: Init, accept: string): Promise<Response> {
    const url = new URL(base + path);
    for (const [name, value] of Object.entries(init.query ?? {})) if (value !== undefined) url.searchParams.set(name, String(value));
    // Writes that may be retried get a key, so a retry after a lost answer does not act twice.
    const idempotencyKey = init.idempotencyKey ?? (init.idempotent ? crypto.randomUUID() : undefined);
    const retryable = method === "GET" || idempotencyKey !== undefined;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await doFetch(url, {
          method,
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            accept,
            ...(init.body !== undefined && { "content-type": "application/json" }),
            ...(idempotencyKey && { "idempotency-key": idempotencyKey }),
          },
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
          signal: init.signal,
        });
      } catch (err) {
        if (!retryable || attempt >= maxRetries || init.signal?.aborted) throw err;
        await backoff(attempt);
        continue;
      }
      if (res.ok) return res;
      if (retryable && attempt < maxRetries && (res.status === 429 || res.status >= 500)) {
        await backoff(attempt, res);
        continue;
      }
      const body = (await res.json().catch(() => null)) as T.PublicErrorBody | null;
      throw new WorkforceError(res.status, body, res.headers.get("request-id"));
    }
  }

  const request = async <Result>(method: Method, path: string, init: Init = {}) =>
    (await (await send(method, path, init, "application/json")).json()) as Result;

  /** Reads server-sent events: one JSON object per `data:` line. */
  async function* events<Event>(method: Method, path: string, init: Init): AsyncGenerator<Event> {
    const res = await send(method, path, init, "text/event-stream");
    if (!res.body) return;
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += value;
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) if (frame.startsWith("data: ")) yield JSON.parse(frame.slice(6)) as Event;
    }
  }

  const id = (value: string) => encodeURIComponent(value);

  return {
    employees: {
      list: (query: T.ListEmployeesQuery = {}, opts?: RequestOptions) => request<T.ListEmployeesResult>("GET", "/v1/employees", { query, ...opts }),
      get: (employeeId: string, opts?: RequestOptions) => request<T.GetEmployeeResult>("GET", `/v1/employees/${id(employeeId)}`, opts),
      /** Version 1, not published. */
      create: (body: T.CreateEmployeeBody, opts?: RequestOptions) => request<T.CreateEmployeeResult>("POST", "/v1/employees", { body, idempotent: true, ...opts }),
      /** A new version with these fields changed; customers keep talking to the published one until `publish`. */
      saveVersion: (employeeId: string, body: T.SaveEmployeeVersionBody, opts?: RequestOptions) =>
        request<T.SaveEmployeeVersionResult>("POST", `/v1/employees/${id(employeeId)}/versions`, { body, idempotent: true, ...opts }),
      /** Makes a version live (default: the latest). */
      publish: (employeeId: string, body: T.PublishEmployeeBody = {}, opts?: RequestOptions) =>
        request<T.PublishEmployeeResult>("POST", `/v1/employees/${id(employeeId)}/publish`, { body, ...opts }),
      /** The employee's published version answers; the reply comes back whole. */
      sendMessage: (employeeId: string, body: T.SendMessageBody, opts?: RequestOptions) =>
        request<T.SendMessageResult>("POST", `/v1/employees/${id(employeeId)}/messages`, { body, idempotent: true, ...opts }),
      /** The reply as it is written: `text` pieces, then `done` (or `error`). Not retried: a turn that started may have acted. */
      streamMessage: (employeeId: string, body: T.StreamMessageBody, opts?: Omit<RequestOptions, "idempotencyKey">) =>
        events<T.StreamEvent>("POST", `/v1/employees/${id(employeeId)}/messages/stream`, { body, ...opts }),
      /** A version's settings (default: the latest): instructions, working hours, escalation, call and post-call settings. */
      getSettings: (employeeId: string, query: T.GetEmployeeSettingsQuery = {}, opts?: RequestOptions) =>
        request<T.GetEmployeeSettingsResult>("GET", `/v1/employees/${id(employeeId)}/settings`, { query, ...opts }),
      listTools: (employeeId: string, opts?: RequestOptions) => request<T.ListEmployeeToolsResult>("GET", `/v1/employees/${id(employeeId)}/tools`, opts),
      /** Replaces the tools the employee may use; applies at once (not per version). */
      setTools: (employeeId: string, body: T.SetEmployeeToolsBody, opts?: RequestOptions) =>
        request<T.SetEmployeeToolsResult>("PUT", `/v1/employees/${id(employeeId)}/tools`, { body, idempotent: true, ...opts }),
      /** The employee's own AI model, voice and other providers. */
      getProviders: (employeeId: string, opts?: RequestOptions) => request<T.GetEmployeeProvidersResult>("GET", `/v1/employees/${id(employeeId)}/providers`, opts),
      /** Sets the AI model (`llm.model`), voice (`tts.voice`) and other providers; applies at once (not per version). */
      setProviders: (employeeId: string, body: T.SetEmployeeProvidersBody, opts?: RequestOptions) =>
        request<T.SetEmployeeProvidersResult>("PUT", `/v1/employees/${id(employeeId)}/providers`, { body, idempotent: true, ...opts }),
      /** Stops answering on every channel until `resume`. */
      pause: (employeeId: string, opts?: RequestOptions) => request<T.PauseEmployeeResult>("POST", `/v1/employees/${id(employeeId)}/pause`, opts),
      /** Active again (needs a published version; 402 while a marketplace monthly fee is unpaid). */
      resume: (employeeId: string, opts?: RequestOptions) => request<T.ResumeEmployeeResult>("POST", `/v1/employees/${id(employeeId)}/resume`, opts),
      /** A new employee with the latest settings, named "<name> (copy)"; not published. */
      duplicate: (employeeId: string, opts?: RequestOptions) =>
        request<T.DuplicateEmployeeResult>("POST", `/v1/employees/${id(employeeId)}/duplicate`, { idempotent: true, ...opts }),
      /** A draft from a description, written by AI (charged; 10 an hour per workspace). Creates nothing: pass `employee` to `create`. */
      generate: (body: T.GenerateEmployeeBody, opts?: RequestOptions) => request<T.GenerateEmployeeResult>("POST", "/v1/employees/generate", { body, ...opts }),
    },
    voices: {
      /** Voices cloned in the workspace; give `voiceId` as the employee's `tts.voice`. */
      list: (opts?: RequestOptions) => request<T.ListVoicesResult>("GET", "/v1/voices", opts),
    },
    conversations: {
      list: (query: T.ListConversationsQuery = {}, opts?: RequestOptions) => request<T.ListConversationsResult>("GET", "/v1/conversations", { query, ...opts }),
      get: (conversationId: string, opts?: RequestOptions) => request<T.GetConversationResult>("GET", `/v1/conversations/${id(conversationId)}`, opts),
      resolve: (conversationId: string, opts?: RequestOptions) =>
        request<T.ResolveConversationResult>("POST", `/v1/conversations/${id(conversationId)}/resolve`, { idempotent: true, ...opts }),
      /** Replies to the customer as a person (needs `conversations:reply`); the AI stays silent from then on. */
      reply: (conversationId: string, body: T.ReplyToConversationBody, opts?: RequestOptions) =>
        request<T.ReplyToConversationResult>("POST", `/v1/conversations/${id(conversationId)}/messages`, { body, idempotent: true, ...opts }),
      /** Takes the conversation over from the AI (needs `conversations:reply`); reply with `reply`, give it back with `returnToAi` or `resolve`. */
      takeOver: (conversationId: string, opts?: RequestOptions) =>
        request<T.TakeOverConversationResult>("POST", `/v1/conversations/${id(conversationId)}/take-over`, opts),
      /** Assigns it to a member of the organization by email; `email: null` puts it back in the unassigned queue. */
      assign: (conversationId: string, body: T.AssignConversationBody, opts?: RequestOptions) =>
        request<T.AssignConversationResult>("POST", `/v1/conversations/${id(conversationId)}/assign`, { body, ...opts }),
      /** Gives a conversation people have back to the AI. */
      returnToAi: (conversationId: string, opts?: RequestOptions) =>
        request<T.ReturnConversationToAiResult>("POST", `/v1/conversations/${id(conversationId)}/return-to-ai`, opts),
    },
    customers: {
      list: (query: T.ListCustomersQuery = {}, opts?: RequestOptions) => request<T.ListCustomersResult>("GET", "/v1/customers", { query, ...opts }),
      get: (customerId: string, opts?: RequestOptions) => request<T.GetCustomerResult>("GET", `/v1/customers/${id(customerId)}`, opts),
      /** Sets one remembered fact (snake_case key). */
      setMemory: (customerId: string, key: string, body: T.SetCustomerMemoryBody, opts?: RequestOptions) =>
        request<T.SetCustomerMemoryResult>("PUT", `/v1/customers/${id(customerId)}/memories/${id(key)}`, { body, idempotent: true, ...opts }),
      deleteMemory: (customerId: string, key: string, opts?: RequestOptions) =>
        request<T.DeleteCustomerMemoryResult>("DELETE", `/v1/customers/${id(customerId)}/memories/${id(key)}`, { idempotent: true, ...opts }),
      /** Everything held about the customer (for a data request). */
      export: (customerId: string, opts?: RequestOptions) => request<T.ExportCustomerResult>("GET", `/v1/customers/${id(customerId)}/export`, opts),
      /** Forgets every memory, the profile and conversation summaries; conversations stay. */
      clearMemories: (customerId: string, opts?: RequestOptions) =>
        request<T.ClearCustomerMemoriesResult>("DELETE", `/v1/customers/${id(customerId)}/memories`, { idempotent: true, ...opts }),
    },
    knowledge: {
      listSources: (query: T.ListKnowledgeSourcesQuery = {}, opts?: RequestOptions) =>
        request<T.ListKnowledgeSourcesResult>("GET", "/v1/knowledge/sources", { query, ...opts }),
      getSource: (sourceId: string, opts?: RequestOptions) => request<T.GetKnowledgeSourceResult>("GET", `/v1/knowledge/sources/${id(sourceId)}`, opts),
      createSource: (body: T.CreateKnowledgeSourceBody, opts?: RequestOptions) =>
        request<T.CreateKnowledgeSourceResult>("POST", "/v1/knowledge/sources", { body, idempotent: true, ...opts }),
      /** Uploads a PDF, Word, Excel, PowerPoint, TXT, CSV, Markdown or HTML file (up to 10 MB); processing continues in the background. */
      uploadDocument: (sourceId: string, file: { name: string; content: Uint8Array | ArrayBuffer }, opts?: RequestOptions) =>
        request<T.UploadDocumentResult>("POST", `/v1/knowledge/sources/${id(sourceId)}/documents`, {
          body: { name: file.name, contentBase64: toBase64(file.content instanceof Uint8Array ? file.content : new Uint8Array(file.content)) },
          idempotent: true,
          ...opts,
        }),
      search: (body: T.SearchKnowledgeBody, opts?: RequestOptions) => request<T.SearchKnowledgeResult>("POST", "/v1/knowledge/search", { body, ...opts }),
      listDocuments: (sourceId: string, query: T.ListKnowledgeDocumentsQuery = {}, opts?: RequestOptions) =>
        request<T.ListKnowledgeDocumentsResult>("GET", `/v1/knowledge/sources/${id(sourceId)}/documents`, { query, ...opts }),
      deleteDocument: (documentId: string, opts?: RequestOptions) =>
        request<T.DeleteKnowledgeDocumentResult>("DELETE", `/v1/knowledge/documents/${id(documentId)}`, opts),
      /** Deletes the source with all its documents. */
      deleteSource: (sourceId: string, opts?: RequestOptions) => request<T.DeleteKnowledgeSourceResult>("DELETE", `/v1/knowledge/sources/${id(sourceId)}`, opts),
    },
    workflows: {
      list: (query: T.ListWorkflowsQuery = {}, opts?: RequestOptions) => request<T.ListWorkflowsResult>("GET", "/v1/workflows", { query, ...opts }),
      get: (workflowId: string, opts?: RequestOptions) => request<T.GetWorkflowResult>("GET", `/v1/workflows/${id(workflowId)}`, opts),
      /** Starts a run of the published version; `input` is what the workflow's {{trigger.*}} templates read. */
      start: (workflowId: string, input: Record<string, unknown> = {}, opts?: RequestOptions) =>
        request<T.StartExecutionResult>("POST", `/v1/workflows/${id(workflowId)}/executions`, { body: { input }, idempotent: true, ...opts }),
      /** Version 1 (blank unless a definition is given), not published. */
      create: (body: T.CreateWorkflowBody, opts?: RequestOptions) => request<T.CreateWorkflowResult>("POST", "/v1/workflows", { body, idempotent: true, ...opts }),
      /** A new version; runs keep using the published one until `publish`. */
      saveVersion: (workflowId: string, body: T.SaveWorkflowVersionBody, opts?: RequestOptions) =>
        request<T.SaveWorkflowVersionResult>("POST", `/v1/workflows/${id(workflowId)}/versions`, { body, idempotent: true, ...opts }),
      /** Makes a version live (default: the latest); a 400 lists what blocks it. */
      publish: (workflowId: string, body: T.PublishWorkflowBody = {}, opts?: RequestOptions) =>
        request<T.PublishWorkflowResult>("POST", `/v1/workflows/${id(workflowId)}/publish`, { body, ...opts }),
    },
    executions: {
      list: (query: T.ListExecutionsQuery = {}, opts?: RequestOptions) => request<T.ListExecutionsResult>("GET", "/v1/executions", { query, ...opts }),
      get: (executionId: string, opts?: RequestOptions) => request<T.GetExecutionResult>("GET", `/v1/executions/${id(executionId)}`, opts),
      /** Runs a failed run again from the step that failed. */
      retry: (executionId: string, opts?: RequestOptions) => request<T.RetryExecutionResult>("POST", `/v1/executions/${id(executionId)}/retry`, opts),
    },
    tools: {
      list: (opts?: RequestOptions) => request<T.ListToolsResult>("GET", "/v1/tools", opts),
      listExecutions: (query: T.ListToolExecutionsQuery = {}, opts?: RequestOptions) =>
        request<T.ListToolExecutionsResult>("GET", "/v1/tools/executions", { query, ...opts }),
    },
    analytics: {
      get: (query: T.GetAnalyticsQuery, opts?: RequestOptions) => request<T.GetAnalyticsResult>("GET", "/v1/analytics", { query, ...opts }),
      /** WhatsApp delivery, read and reply rates, top errors and a split by template. */
      whatsappInsights: (query: T.GetWhatsAppInsightsQuery, opts?: RequestOptions) =>
        request<T.GetWhatsAppInsightsResult>("GET", "/v1/whatsapp/insights", { query, ...opts }),
    },
    webhooks: {
      list: (opts?: RequestOptions) => request<T.ListWebhookEndpointsResult>("GET", "/v1/webhooks", opts),
      get: (endpointId: string, opts?: RequestOptions) => request<T.GetWebhookEndpointResult>("GET", `/v1/webhooks/${id(endpointId)}`, opts),
      /** Not retried. The signing secret is in this answer only. */
      create: (body: T.CreateWebhookEndpointBody, opts?: RequestOptions) => request<T.CreateWebhookEndpointResult>("POST", "/v1/webhooks", { body, ...opts }),
      update: (endpointId: string, body: T.UpdateWebhookEndpointBody, opts?: RequestOptions) =>
        request<T.UpdateWebhookEndpointResult>("PATCH", `/v1/webhooks/${id(endpointId)}`, { body, ...opts }),
      delete: (endpointId: string, opts?: RequestOptions) => request<T.DeleteWebhookEndpointResult>("DELETE", `/v1/webhooks/${id(endpointId)}`, opts),
      /** Sends a webhook.test event now; answers with the delivery and its first attempt. */
      test: (endpointId: string, opts?: RequestOptions) => request<T.TestWebhookEndpointResult>("POST", `/v1/webhooks/${id(endpointId)}/test`, opts),
    },
    demoLinks: {
      /** A public page where anyone can chat with (and call) the published employee, until it expires or is revoked. */
      create: (employeeId: string, body: T.CreateDemoLinkBody, opts?: RequestOptions) =>
        request<T.CreateDemoLinkResult>("POST", `/v1/employees/${id(employeeId)}/demo-links`, { body, idempotent: true, ...opts }),
      list: (employeeId: string, opts?: RequestOptions) => request<T.ListDemoLinksResult>("GET", `/v1/employees/${id(employeeId)}/demo-links`, opts),
      /** The page stops working at once. */
      revoke: (demoLinkId: string, opts?: RequestOptions) => request<T.RevokeDemoLinkResult>("DELETE", `/v1/demo-links/${id(demoLinkId)}`, { idempotent: true, ...opts }),
    },
    phoneNumbers: {
      /** The workspace's numbers, each with its health (the answer rate of its recent calls). */
      list: (opts?: RequestOptions) => request<T.ListPhoneNumbersResult>("GET", "/v1/phone-numbers", opts),
    },
    callConsents: {
      /** Consent to promotional calls: calls from an Indian 140 number need it. */
      add: (body: T.AddCallConsentsBody, opts?: RequestOptions) => request<T.AddCallConsentsResult>("POST", "/v1/call-consents", { body, idempotent: true, ...opts }),
      withdraw: (phone: string, opts?: RequestOptions) => request<T.WithdrawCallConsentResult>("DELETE", `/v1/call-consents/${id(phone)}`, opts),
      /** Whether the number has consent on record (`consented`). */
      check: (phone: string, opts?: RequestOptions) => request<T.GetCallConsentResult>("GET", `/v1/call-consents/${id(phone)}`, opts),
    },
    calendar: {
      /** Meetings the employees booked that start in [from, to) (ISO times, at most 62 days). */
      listEvents: (query: T.ListCalendarEventsQuery, opts?: RequestOptions) => request<T.ListCalendarEventsResult>("GET", "/v1/calendar/events", { query, ...opts }),
      getEvent: (eventId: string, opts?: RequestOptions) => request<T.GetCalendarEventResult>("GET", `/v1/calendar/events/${id(eventId)}`, opts),
      /** Free and busy times on one local date (YYYY-MM-DD) in the employee's time zone. */
      availability: (employeeId: string, query: T.GetCalendarAvailabilityQuery, opts?: RequestOptions) =>
        request<T.GetCalendarAvailabilityResult>("GET", `/v1/employees/${id(employeeId)}/calendar/availability`, { query, ...opts }),
      /** Books a meeting at a local date and time; a taken slot is a 409 that lists the busy times (needs `calendar:write`). */
      book: (employeeId: string, body: T.BookMeetingBody, opts?: RequestOptions) =>
        request<T.BookMeetingResult>("POST", `/v1/employees/${id(employeeId)}/calendar/events`, { body, idempotent: true, ...opts }),
      /** Moves a meeting with a customer to a new local date and time, keeping its length. */
      reschedule: (eventId: string, body: T.RescheduleMeetingBody, opts?: RequestOptions) =>
        request<T.RescheduleMeetingResult>("POST", `/v1/calendar/events/${id(eventId)}/reschedule`, { body, ...opts }),
      cancel: (eventId: string, opts?: RequestOptions) => request<T.CancelMeetingResult>("POST", `/v1/calendar/events/${id(eventId)}/cancel`, opts),
    },
    destinations: {
      /** Where the employee's finished calls are sent. */
      list: (employeeId: string, opts?: RequestOptions) => request<T.ListDestinationsResult>("GET", `/v1/employees/${id(employeeId)}/destinations`, opts),
      /** Not retried. A webhook's signing secret is in this answer only. */
      create: (employeeId: string, body: T.CreateDestinationBody, opts?: RequestOptions) =>
        request<T.CreateDestinationResult>("POST", `/v1/employees/${id(employeeId)}/destinations`, { body, ...opts }),
      delete: (employeeId: string, destinationId: string, opts?: RequestOptions) =>
        request<T.DeleteDestinationResult>("DELETE", `/v1/employees/${id(employeeId)}/destinations/${id(destinationId)}`, opts),
      /** Changes only the fields sent; a webhook keeps its signing secret. */
      update: (employeeId: string, destinationId: string, body: T.UpdateDestinationBody, opts?: RequestOptions) =>
        request<T.UpdateDestinationResult>("PATCH", `/v1/employees/${id(employeeId)}/destinations/${id(destinationId)}`, { body, ...opts }),
      /** Sends a sample call now; answers with the delivery and its first attempt. */
      test: (employeeId: string, destinationId: string, opts?: RequestOptions) =>
        request<T.TestDestinationResult>("POST", `/v1/employees/${id(employeeId)}/destinations/${id(destinationId)}/test`, opts),
      /** The latest 50 deliveries, newest first. */
      listDeliveries: (employeeId: string, destinationId: string, opts?: RequestOptions) =>
        request<T.ListDestinationDeliveriesResult>("GET", `/v1/employees/${id(employeeId)}/destinations/${id(destinationId)}/deliveries`, opts),
    },
    callLists: {
      /** A draft; `start` begins calling. */
      create: (body: T.CreateCallListBody, opts?: RequestOptions) => request<T.CreateCallListResult>("POST", "/v1/call-lists", { body, idempotent: true, ...opts }),
      /** A list with its contacts counted per status. */
      get: (callListId: string, opts?: RequestOptions) => request<T.GetCallListResult>("GET", `/v1/call-lists/${id(callListId)}`, opts),
      start: (callListId: string, opts?: RequestOptions) => request<T.StartCallListResult>("POST", `/v1/call-lists/${id(callListId)}/start`, opts),
      pause: (callListId: string, opts?: RequestOptions) => request<T.PauseCallListResult>("POST", `/v1/call-lists/${id(callListId)}/pause`, opts),
      cancel: (callListId: string, opts?: RequestOptions) => request<T.CancelCallListResult>("POST", `/v1/call-lists/${id(callListId)}/cancel`, opts),
      /** The workspace's call lists, newest first (at most 100). */
      list: (opts?: RequestOptions) => request<T.ListCallListsResult>("GET", "/v1/call-lists", opts),
      /** Adds contacts to a running list; each is checked like a new list. A completed list runs again. */
      addEntries: (callListId: string, body: T.AddCallListEntriesBody, opts?: RequestOptions) =>
        request<T.AddCallListEntriesResult>("POST", `/v1/call-lists/${id(callListId)}/entries`, { body, idempotent: true, ...opts }),
      /** Queues the contacts not reached or failed again; a completed list runs again. */
      retry: (callListId: string, opts?: RequestOptions) => request<T.RetryCallListResult>("POST", `/v1/call-lists/${id(callListId)}/retry`, opts),
      /** Sets the budget (`budgetUsd`, null: no limit). */
      update: (callListId: string, body: T.UpdateCallListBody, opts?: RequestOptions) =>
        request<T.UpdateCallListResult>("PATCH", `/v1/call-lists/${id(callListId)}`, { body, ...opts }),
      /** Deletes a list that is not running (needs `calls:delete`); its calls stay in the call log. */
      delete: (callListId: string, opts?: RequestOptions) => request<T.DeleteCallListResult>("DELETE", `/v1/call-lists/${id(callListId)}`, opts),
      /** What calling this many contacts may cost. */
      estimate: (query: T.EstimateCallListQuery, opts?: RequestOptions) => request<T.EstimateCallListResult>("GET", "/v1/call-lists/estimate", { query, ...opts }),
    },
    broadcasts: {
      /** Sends an approved WhatsApp template to a list of numbers: created and launched at once, within the number's Meta tier per 24 hours. */
      create: (body: T.CreateBroadcastBody, opts?: RequestOptions) => request<T.CreateBroadcastResult>("POST", "/v1/broadcasts", { body, idempotent: true, ...opts }),
      /** The workspace's broadcasts, newest first (at most 100). */
      list: (opts?: RequestOptions) => request<T.ListBroadcastsResult>("GET", "/v1/broadcasts", opts),
      /** A broadcast with its recipients counted per status. */
      get: (broadcastId: string, opts?: RequestOptions) => request<T.GetBroadcastResult>("GET", `/v1/broadcasts/${id(broadcastId)}`, opts),
      pause: (broadcastId: string, opts?: RequestOptions) => request<T.PauseBroadcastResult>("POST", `/v1/broadcasts/${id(broadcastId)}/pause`, opts),
      resume: (broadcastId: string, opts?: RequestOptions) => request<T.ResumeBroadcastResult>("POST", `/v1/broadcasts/${id(broadcastId)}/resume`, opts),
      /** For good: what was sent stays sent, the rest is never sent. */
      cancel: (broadcastId: string, opts?: RequestOptions) => request<T.CancelBroadcastResult>("POST", `/v1/broadcasts/${id(broadcastId)}/cancel`, opts),
    },
    wallet: {
      /** The organization's prepaid wallet in rupees (needs `billing:read`); `wallet.low` and `wallet.empty` webhooks say when it runs down. */
      get: (opts?: RequestOptions) => request<T.GetWalletResult>("GET", "/v1/wallet", opts),
    },
    calls: {
      /** The published employee calls someone. */
      place: (employeeId: string, body: T.PlaceCallBody, opts?: RequestOptions) =>
        request<T.PlaceCallResult>("POST", `/v1/employees/${id(employeeId)}/calls`, { body, idempotent: true, ...opts }),
      list: (query: T.ListCallsQuery = {}, opts?: RequestOptions) => request<T.ListCallsResult>("GET", "/v1/calls", { query, ...opts }),
      /** A call with its transcript, analysis and a recording link valid for 7 days. */
      get: (callId: string, opts?: RequestOptions) => request<T.GetCallResult>("GET", `/v1/calls/${id(callId)}`, opts),
      /** Rings the salesperson from one of your numbers, then connects them to the lead; both hear that the call is recorded. */
      bridge: (body: T.BridgeCallBody, opts?: RequestOptions) => request<T.BridgeCallResult>("POST", "/v1/calls/bridge", { body, idempotent: true, ...opts }),
      /** Connect rate, lead funnel, best time to call, per employee and provider, time to answer and line spend (needs `analytics:read`). */
      analytics: (query: T.GetCallAnalyticsQuery = {}, opts?: RequestOptions) => request<T.GetCallAnalyticsResult>("GET", "/v1/calls/analytics", { query, ...opts }),
      /** Deletes the call's recording for good (needs `calls:delete`). */
      deleteRecording: (callId: string, opts?: RequestOptions) => request<T.DeleteCallRecordingResult>("DELETE", `/v1/calls/${id(callId)}/recording`, opts),
    },
    /** Every item of a list, page after page: `for await (const c of client.paginate(client.conversations.list, { employeeId }))`. */
    async *paginate<F extends (query: never) => Promise<Page<unknown>>>(
      list: F,
      query: NonNullable<Parameters<F>[0]> = {} as NonNullable<Parameters<F>[0]>,
    ): AsyncGenerator<Awaited<ReturnType<F>>["data"][number]> {
      const next = list as unknown as (q: object) => Promise<Page<Awaited<ReturnType<F>>["data"][number]>>;
      let cursor = (query as { cursor?: string }).cursor;
      do {
        const page = await next({ ...(query as object), cursor });
        yield* page.data;
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
    },
  };
}
export type WorkforceClient = ReturnType<typeof createClient>;

// ---- Webhooks ----

export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookVerificationError";
  }
}

type HeaderBag = Headers | Record<string, string | string[] | undefined>;
const header = (headers: HeaderBag, name: string) => {
  const value = headers instanceof Headers ? headers.get(name) : (headers[name] ?? headers[name.toLowerCase()]);
  return Array.isArray(value) ? value[0] : (value ?? undefined);
};
const base64 = (bytes: ArrayBuffer) => toBase64(new Uint8Array(bytes));
const sameText = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

/**
 * Checks a webhook request and returns its event. Pass the raw body text exactly as received (not re-serialized JSON),
 * the request's headers and the endpoint's signing secret (`whsec_...`). Throws WebhookVerificationError when no
 * signature matches or the timestamp is older (or newer) than `toleranceSec`, which stops replays. While a secret is
 * being rotated, requests carry two signatures, so the old and the new secret both verify.
 * Deduplicate on `event.id`: retries of one event carry the same id.
 */
export async function verifyWebhook(
  payload: string,
  headers: HeaderBag,
  secret: string,
  { toleranceSec = 300, now = Date.now() }: { toleranceSec?: number; now?: number } = {},
): Promise<T.WebhookEvent> {
  const id = header(headers, "webhook-id");
  const timestamp = header(headers, "webhook-timestamp");
  const signatures = header(headers, "webhook-signature");
  if (!id || !timestamp || !signatures) throw new WebhookVerificationError("Missing webhook-id, webhook-timestamp or webhook-signature");
  const seconds = Number(timestamp);
  if (!Number.isInteger(seconds) || Math.abs(now / 1000 - seconds) > toleranceSec) throw new WebhookVerificationError("The timestamp is too old or in the future");
  const raw = Uint8Array.from(atob(secret.replace(/^whsec_/, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = base64(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${payload}`)));
  const valid = signatures.split(" ").some((s) => s.startsWith("v1,") && sameText(s.slice(3), expected));
  if (!valid) throw new WebhookVerificationError("The signature does not match");
  return JSON.parse(payload) as T.WebhookEvent;
}
