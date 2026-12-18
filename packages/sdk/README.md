# @workforce/sdk

TypeScript client for the AI Workforce public API (`/v1`). No dependencies (fetch and Web Crypto): Node 18+, Deno, Bun,
edge runtimes.

```ts
import { createClient, verifyWebhook } from "@workforce/sdk";

const wf = createClient({ apiKey: process.env.WORKFORCE_API_KEY!, baseUrl: "https://api.example.com" });

const { reply } = await wf.employees.sendMessage("EMPLOYEE_ID", { message: "What are your hours?", customer: "rahul@example.com" });

// Fill {{plan}} in the employee's instructions; the value stays on the conversation for later messages.
await wf.employees.sendMessage("EMPLOYEE_ID", { message: "Can I upgrade?", variables: { plan: "Gold" } });

for await (const event of wf.employees.streamMessage("EMPLOYEE_ID", { message: "Hi" }))
  if (event.type === "text") process.stdout.write(event.text);

for await (const conversation of wf.paginate(wf.conversations.list, { employeeId: "EMPLOYEE_ID" })) console.log(conversation.title);

// In your webhook handler: the raw body text, the headers, the endpoint's signing secret.
const event = await verifyWebhook(rawBody, request.headers, process.env.WORKFORCE_WEBHOOK_SECRET!);
```

Errors throw `WorkforceError` (`status`, `type`, `issues`, `requestId`). Reads, and writes that carry an idempotency key
(the SDK adds one), are retried after network errors, 429 (honouring Retry-After) and 5xx. Types are generated from the
API's contract; the full description is `GET /v1/openapi.json`.

## Methods

- `employees`: `list`, `get`, `create`, `saveVersion` (also `workingHours`, `escalation`, `calls`, `postCall`), `publish`,
  `sendMessage`, `streamMessage`, `getSettings`, `listTools`, `setTools`, `getProviders`, `setProviders` (AI model and voice),
  `pause`, `resume`, `duplicate`, `generate` (an AI draft from a description; charged, creates nothing)
- `voices`: `list`
- `conversations`: `list`, `get`, `resolve`, `reply` (as a person; key needs `conversations:reply`)
- `customers`: `list`, `get`, `setMemory`, `deleteMemory`, `export`, `clearMemories`
- `knowledge`: `listSources`, `getSource`, `createSource`, `uploadDocument`, `search`, `listDocuments`, `deleteDocument`, `deleteSource`
- `workflows`: `list`, `get`, `start`, `create`, `saveVersion`, `publish`; `executions`: `list`, `get`, `retry`; `tools`: `list`, `listExecutions`
- `analytics`: `get`, `whatsappInsights`
- `webhooks`: `list`, `get`, `create`, `update`, `delete`, `test` (keys need `webhooks:read` / `webhooks:write`)
- `calls`: `place`, `list`, `get`, `bridge`, `analytics` (`analytics:read`), `deleteRecording` (`calls:delete`)
- `callLists`: `create`, `get`, `list`, `start`, `pause`, `cancel`, `addEntries`, `retry`, `update` (budget), `estimate`,
  `delete` (`calls:delete`)
- `destinations`: `list`, `create`, `update`, `delete`, `test`, `listDeliveries`
- `callConsents`: `add`, `withdraw`, `check`; `calendar`: `listEvents` (`calendar:read`)
- `demoLinks`, `phoneNumbers`, `broadcasts`
- `paginate`, `verifyWebhook`
