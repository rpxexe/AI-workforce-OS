// The developer guide for the public API, webhooks and SDKs: one source for the /docs page and the Word document
// (scripts/export-api-docs.ts). The endpoint reference is not here: it is built from the API's contract (openApiDocument).
// No "@/" imports: the export script runs this file on Node directly.
import { API_SCOPE_LABELS, API_SCOPES, WEBHOOK_EVENT_LABELS, WEBHOOK_EVENTS } from "@workforce/shared";

export type DocBlock =
  | { kind: "p"; text: string }
  | { kind: "list"; items: string[] }
  | ({ kind: "code" } & DocCode)
  | { kind: "codeTabs"; items: DocCode[] }
  | { kind: "cards"; items: { title: string; text: string }[] }
  | { kind: "steps"; items: { title: string; text: string; code?: DocCode }[] }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "note"; title: string; text: string };
export type DocCode = { title: string; lang: "bash" | "ts" | "python" | "json" | "http"; code: string };
export type DocSection = { id: string; title: string; lead: string; blocks: DocBlock[] };

/** Where the examples point. The page passes the real address; the Word document uses the placeholder. */
export const API_PLACEHOLDER = "https://api.example.com";

const pairs = (rows: [string, string][]) => rows.map(([title, text]) => ({ title, text }));

export function apiGuide(base = API_PLACEHOLDER): DocSection[] {
  return [
    {
      id: "overview",
      title: "Overview",
      lead: "Connect your own software to your AI employees: send them messages, place calls, keep their knowledge up to date and hear about everything they do.",
      blocks: [
        { kind: "p", text: `The API is a JSON REST API at \`${base}/v1\`. It does what the dashboard does: everything an API key may touch is listed in the reference, built from the same contract the server checks every request against.` },
        {
          kind: "list",
          items: [
            "**API**: read and change AI employees, conversations, customers, knowledge, workflows, calls, call lists and broadcasts.",
            "**Webhooks**: we send your server a signed HTTPS request when something happens, such as a message, a finished call or a resolved conversation.",
            "**SDKs**: TypeScript (`@workforce/sdk`) and Python (`workforce-sdk`) clients with typed methods, retries, pagination, streaming and webhook verification.",
          ],
        },
        { kind: "p", text: "An API key belongs to one workspace. Every request it makes sees only that workspace, and only with the permissions (scopes) given to the key. Usage through the API is charged to the organization's wallet like any other use." },
      ],
    },
    {
      id: "use-cases",
      title: "What you can build",
      lead: "Common jobs, with the calls that do them.",
      blocks: [
        {
          kind: "cards",
          items: pairs([
            ["Put an AI employee inside your own app or website", "`POST /v1/employees/{id}/messages` (or `/messages/stream` for word-by-word replies). Pass `customer` so the employee remembers the person across channels."],
            ["Have the AI call a lead the moment they sign up", "`POST /v1/employees/{id}/calls` with the phone number and variables, from your signup handler."],
            ["Run a calling campaign from your CRM", "`POST /v1/call-lists`, add contacts with `POST /v1/call-lists/{id}/entries`, then `POST /v1/call-lists/{id}/start`. Get `call.completed` webhooks as calls end."],
            ["Copy call results into your CRM or sheet", "Subscribe a webhook to `call.completed`; each event carries the transcript, summary and extracted fields. Or read `GET /v1/calls/{id}`."],
            ["Keep the employee's knowledge in step with your docs", "`POST /v1/knowledge/sources/{id}/documents` when a document changes, delete the old one, and wait for `knowledge.document.processed`."],
            ["Let your support team answer from your own tool", "Subscribe to `human.handoff` and `message.received`, reply as a person with `POST /v1/conversations/{id}/messages` (permission `conversations:reply`), then `POST /v1/conversations/{id}/resolve`."],
            ["Update what the AI knows about a customer", "`PUT /v1/customers/{id}/memories/{key}` (for example their plan or last order) before they call or message."],
            ["Change an employee's instructions from your release process", "`POST /v1/employees/{id}/versions` saves a new version; `POST /v1/employees/{id}/publish` makes it live. `employee.published` tells your other systems."],
            ["Change working hours, escalation or call settings", "`GET /v1/employees/{id}/settings` to read them; send only what changes in `POST /v1/employees/{id}/versions` (`workingHours`, `escalation`, `calls`, `postCall`), then publish."],
            ["Choose the AI model, voice and tools", "`PUT /v1/employees/{id}/providers` (model and voice, `GET /v1/voices` lists voices) and `PUT /v1/employees/{id}/tools`. These apply at once, without a new version."],
            ["Manage webhook endpoints from code", "`POST /v1/webhooks` (the secret is in this answer only), `PATCH`/`DELETE /v1/webhooks/{id}`, `POST /v1/webhooks/{id}/test`. Needs `webhooks:write`."],
            ["Send WhatsApp broadcasts from your system", "`POST /v1/broadcasts` with an approved template and recipients; read delivery with `GET /v1/broadcasts/{id}` and `GET /v1/whatsapp/insights`."],
            ["Draft a new employee from a description", "`POST /v1/employees/generate` returns ready settings (it uses AI, so it is charged); create it with `POST /v1/employees`. Copy one with `POST /v1/employees/{id}/duplicate`, stop and start it with `/pause` and `/resume`."],
            ["Build and run journeys from code", "`POST /v1/workflows`, save changes with `POST /v1/workflows/{id}/versions`, `POST /v1/workflows/{id}/publish`, start with `POST /v1/workflows/{id}/executions`, retry a failed run with `POST /v1/executions/{id}/retry`."],
            ["Show bookings in your own system", "`GET /v1/calendar/events?from&to` (permission `calendar:read`)."],
            ["Check consent before a promotional call", "`GET /v1/call-consents/{phone}` answers `consented: true` or `false`."],
            ["Answer a customer's data request", "`GET /v1/customers/{id}/export` returns everything kept about them; `DELETE /v1/customers/{id}/memories` clears what employees remember."],
            ["Report on results in your own dashboard", "`GET /v1/analytics` for totals and a daily series, `GET /v1/calls/analytics` for calls; lists of conversations, calls and tool calls for detail."],
          ]),
        },
      ],
    },
    {
      id: "quick-start",
      title: "Quick start",
      lead: "From no key to an answer from your AI employee in three steps.",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Create a key", text: "In the dashboard open Settings > API Keys, press Create key, choose the permissions it needs, and copy it. It starts with `wfk_` and is shown once." },
            { title: "Find an employee", text: "List the workspace's AI employees and copy the `id` of the one to talk to.", code: { title: "Terminal", lang: "bash", code: `curl ${base}/v1/employees \\\n  -H "Authorization: Bearer $WORKFORCE_API_KEY"` } },
            {
              title: "Send it a message",
              text: "The published version answers. The conversation is saved and shows in the dashboard's inbox.",
              code: { title: "Terminal", lang: "bash", code: `curl ${base}/v1/employees/EMPLOYEE_ID/messages \\\n  -H "Authorization: Bearer $WORKFORCE_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{ "message": "What are your opening hours?", "customer": "rahul@example.com" }'` },
            },
          ],
        },
        { kind: "p", text: "Send the returned `conversationId` with the next message to continue the same conversation." },
      ],
    },
    {
      id: "authentication",
      title: "Authentication and permissions",
      lead: "Every request carries an API key, and each key carries only the permissions you gave it.",
      blocks: [
        { kind: "code", title: "Header", lang: "http", code: "Authorization: Bearer wfk_..." },
        {
          kind: "list",
          items: [
            "Keys are made by admins in Settings > API Keys. A key works in one workspace.",
            "**Scopes** limit what a key may do; a route needing a scope the key lacks answers 403.",
            "**Requests per minute** are set per key; over it the API answers 429 with `Retry-After`.",
            "**IP allowlist**: optionally, only requests from listed addresses are accepted.",
            "**Expiry** and **rotation**: a rotated key keeps working for a grace period you choose, so you can deploy the new one without downtime. Revoking stops it at once.",
            "Keep keys on your server. Never put one in a browser or mobile app.",
          ],
        },
        { kind: "table", head: ["Scope", "Allows"], rows: API_SCOPES.map((s) => [`\`${s}\``, API_SCOPE_LABELS[s]]) },
      ],
    },
    {
      id: "requests",
      title: "Requests, errors and limits",
      lead: "How every endpoint behaves.",
      blocks: [
        { kind: "p", text: "Send and receive JSON (`Content-Type: application/json`). Dates are ISO 8601 in UTC. Identifiers are strings." },
        {
          kind: "table",
          head: ["Status", "Meaning"],
          rows: [
            ["200 / 201 / 202", "Done / created / accepted and running"],
            ["400", "The request is invalid; `issues` lists each field"],
            ["401", "The key is missing, wrong, expired or revoked"],
            ["402", "The organization's wallet is empty or a plan limit is reached"],
            ["403", "The key lacks the scope this route needs"],
            ["404", "Not found in the key's workspace"],
            ["409", "Conflicts with the current state (the message says why)"],
            ["429", "Too many requests for this key; wait `Retry-After` seconds"],
            ["5xx", "Our side; safe to retry with the same idempotency key"],
          ],
        },
        { kind: "code", title: "Error body", lang: "json", code: `{\n  "error": {\n    "type": "invalid_request",\n    "message": "message: Required",\n    "issues": [{ "path": "message", "message": "Required" }]\n  }\n}` },
        { kind: "p", text: "`error.type` is one of `invalid_request`, `authentication_failed`, `permission_denied`, `not_found`, `conflict`, `limit_reached`, `rate_limited`, `organization_suspended` and `server_error`. Every answer has a `request-id` header (quote it when asking for help) and `x-ratelimit-limit`, `x-ratelimit-remaining` and `x-ratelimit-reset`." },
        { kind: "note", title: "Pagination", text: "Lists take `limit` (1 to 100) and `cursor`, and answer `{ data, nextCursor }`, newest first. Pass `nextCursor` as `cursor` to get the next page; it is null on the last one. The SDKs' `paginate` does this for you." },
        {
          kind: "note",
          title: "Idempotency",
          text: "Creates (messages, calls, versions, runs) accept an `Idempotency-Key` header. Retrying with the same key returns the first answer (with `Idempotent-Replayed: true`) instead of doing the work twice. A request that failed leaves nothing behind, so it can be retried. The SDKs add a key to every such request.",
        },
      ],
    },
    {
      id: "streaming",
      title: "Streaming replies",
      lead: "Show the employee's answer as it is written.",
      blocks: [
        { kind: "p", text: "`POST /v1/employees/{id}/messages/stream` takes the same body as `/messages` and answers with server-sent events. Each `data:` line is JSON: `text` events carry the next piece of the reply, then one `done` (the conversation id, the customer's message and the reply, and whether people have the conversation) or `error`." },
        { kind: "code", title: "Events", lang: "http", code: 'data: {"type":"text","text":"Yes, we open at "}\n\ndata: {"type":"text","text":"9 am."}\n\ndata: {"type":"done","conversationId":"...","status":"answered","handoff":false,"message":{...},"reply":{...}}' },
      ],
    },
    {
      id: "webhooks",
      title: "Webhooks",
      lead: "We tell your server when something happens, so you never have to poll.",
      blocks: [
        { kind: "p", text: "Add an endpoint in Settings > Webhooks (or with `POST /v1/webhooks`), choose its events, and copy its signing secret (`whsec_...`, shown once). Press Send test to see a `webhook.test` event arrive." },
        { kind: "table", head: ["Event", "When"], rows: WEBHOOK_EVENTS.map((e) => [`\`${e}\``, WEBHOOK_EVENT_LABELS[e]]) },
        { kind: "p", text: "Each event is a POST with this JSON body. `data` is the same object the API returns for that thing (a conversation, a message, a call...)." },
        { kind: "code", title: "Body", lang: "json", code: `{\n  "id": "...",\n  "type": "call.completed",\n  "createdAt": "2026-12-18T09:30:00.000Z",\n  "workspaceId": "...",\n  "data": { "id": "...", "...": "the call, as GET /v1/calls/{id} returns it" }\n}` },
        {
          kind: "list",
          items: [
            "**Answer with any 2xx within 10 seconds.** Do slow work after answering.",
            "**Retries**: anything else is tried again after 1 minute, 5 minutes, 30 minutes, 2 hours, 5 hours, 10 hours and 24 hours, then marked failed. You can send any delivery again from the dashboard.",
            "**Duplicates**: the same event can arrive twice; `id` (also the `webhook-id` header) is the same on every attempt, so skip ids you have seen.",
            "**Order** is not guaranteed; use `createdAt`.",
          ],
        },
        { kind: "p", text: "**Check the signature** before trusting a request. We follow the Standard Webhooks scheme: headers `webhook-id`, `webhook-timestamp` and `webhook-signature` (`v1,<base64 HMAC-SHA256 of id.timestamp.body>`, keyed with the secret after `whsec_`). During a secret rotation two signatures are sent, separated by a space; accept either. Reject timestamps more than 5 minutes old. The SDKs do all of this:" },
        {
          kind: "codeTabs",
          items: [
        {
          title: "Node (Express)",
          lang: "ts",
          code: `import express from "express";\nimport { verifyWebhook } from "@workforce/sdk";\n\nconst app = express();\n// The raw body: the signature covers the exact bytes sent.\napp.post("/webhooks/workforce", express.text({ type: "*/*" }), async (req, res) => {\n  let event;\n  try {\n    event = await verifyWebhook(req.body, req.headers, process.env.WORKFORCE_WEBHOOK_SECRET!);\n  } catch {\n    return res.sendStatus(400);\n  }\n  res.sendStatus(204);\n  if (event.type === "call.completed") await saveCall(event.data);\n});`,
        },
        {
          title: "Python (Flask)",
          lang: "python",
          code: `import os\nfrom flask import Flask, request\nfrom workforce_sdk import WebhookVerificationError, verify_webhook\n\napp = Flask(__name__)\n\n@app.post("/webhooks/workforce")\ndef workforce():\n    try:\n        event = verify_webhook(request.get_data(), request.headers, os.environ["WORKFORCE_WEBHOOK_SECRET"])\n    except WebhookVerificationError:\n        return "", 400\n    if event["type"] == "message.received":\n        print(event["data"]["text"])\n    return "", 204`,
        },
          ],
        },
      ],
    },
    {
      id: "sdks",
      title: "SDKs",
      lead: "Typed clients for TypeScript and Python. Both are MIT licensed and have no dependencies.",
      blocks: [
        {
          kind: "list",
          items: [
            "One method per endpoint, grouped like the reference (`employees`, `conversations`, `calls`...).",
            "Retries after network errors, 429 (waiting for `Retry-After`) and 5xx; writes are retried only with an idempotency key, which the SDK adds.",
            "`paginate` walks every page of a list; `streamMessage` / `stream_message` yields reply events.",
            "Errors raise `WorkforceError` with `status`, `type`, `issues` and the request id.",
            "`verifyWebhook` / `verify_webhook` checks webhook signatures.",
          ],
        },
        {
          kind: "codeTabs",
          items: [
        {
          title: "TypeScript",
          lang: "ts",
          code: `import { createClient } from "@workforce/sdk";\n\nconst wf = createClient({ apiKey: process.env.WORKFORCE_API_KEY!, baseUrl: "${base}" });\n\nconst { reply, conversationId } = await wf.employees.sendMessage("EMPLOYEE_ID", {\n  message: "What are your hours?",\n  customer: "rahul@example.com",\n});\n\nfor await (const event of wf.employees.streamMessage("EMPLOYEE_ID", { message: "Hi", conversationId }))\n  if (event.type === "text") process.stdout.write(event.text);\n\nfor await (const call of wf.paginate(wf.calls.list, {})) console.log(call.id, call.status);`,
        },
        {
          title: "Python",
          lang: "python",
          code: `import os\nfrom workforce_sdk import Client\n\nwf = Client(api_key=os.environ["WORKFORCE_API_KEY"], base_url="${base}")\n\nanswer = wf.employees.send_message("EMPLOYEE_ID", message="What are your hours?", customer="rahul@example.com")\nprint(answer["reply"]["text"])\n\nfor event in wf.employees.stream_message("EMPLOYEE_ID", message="Hi"):\n    if event["type"] == "text":\n        print(event["text"], end="")\n\nfor call in wf.paginate(wf.calls.list):\n    print(call["id"], call["status"])`,
        },
          ],
        },
        { kind: "p", text: "Python takes keyword arguments with Python names (`employee_id`, `time_zone`); the SDK sends the API's names. The full contract, for generating clients in other languages, is `GET /v1/openapi.json` (OpenAPI 3.1)." },
      ],
    },
  ];
}

const fence = (c: DocCode) => `\`\`\`${c.lang}\n${c.code}\n\`\`\``;
const mdTable = (head: string[], rows: string[][]) =>
  [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map((c) => c.replace(/\|/g, "\\|")).join(" | ")} |`)].join("\n");

/** The guide as Markdown: for "Copy page" and for AI assistants. */
export function guideMarkdown(sections: DocSection[], title = "Build on your AI employees") {
  const block = (b: DocBlock): string => {
    switch (b.kind) {
      case "p":
        return b.text;
      case "list":
        return b.items.map((i) => `- ${i}`).join("\n");
      case "code":
        return `${b.title}:\n\n${fence(b)}`;
      case "codeTabs":
        return b.items.map((c) => `${c.title}:\n\n${fence(c)}`).join("\n\n");
      case "cards":
        return b.items.map((i) => `- **${i.title}**: ${i.text}`).join("\n");
      case "steps":
        return b.items.map((i, n) => `${n + 1}. **${i.title}.** ${i.text}${i.code ? `\n\n${fence(i.code)}` : ""}`).join("\n\n");
      case "table":
        return mdTable(b.head, b.rows);
      case "note":
        return `> **${b.title}.** ${b.text}`;
    }
  };
  return [`# ${title}`, ...sections.map((s) => [`## ${s.title}`, s.lead, ...s.blocks.map(block)].join("\n\n"))].join("\n\n") + "\n";
}
