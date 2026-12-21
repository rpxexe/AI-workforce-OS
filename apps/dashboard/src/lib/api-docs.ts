// The developer docs for the public API, webhooks, SDKs and MCP: one source for the /docs pages, their Markdown (Copy page)
// and the Word document (scripts/export-api-docs.mts). The endpoint reference is not here: it is built from the API's
// contract (lib/api-reference.ts). No "@/" imports: the export script runs this file on Node directly.
import { API_SCOPE_LABELS, API_SCOPES, WEBHOOK_EVENT_LABELS, WEBHOOK_EVENTS } from "@workforce/shared";

export type DocCode = { title: string; lang: "bash" | "ts" | "python" | "json" | "http"; code: string };
export type DocBlock =
  | { kind: "p"; text: string }
  | { kind: "list"; items: string[] }
  | ({ kind: "code" } & DocCode)
  | { kind: "codeTabs"; items: DocCode[] }
  | { kind: "cards"; items: { title: string; text: string; href?: string }[] }
  | { kind: "steps"; items: { title: string; text: string; code?: DocCode }[] }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "note"; title: string; text: string };
export type DocSection = { id: string; title: string; lead?: string; blocks: DocBlock[] };
/** One page of the docs. `slug` "" is /docs. */
export type DocPage = { slug: string; group: string; title: string; description: string; sections: DocSection[] };

/** Where the examples point. The pages pass the real address; the Word document uses the placeholder. */
export const API_PLACEHOLDER = "https://api.example.com";

const p = (text: string): DocBlock => ({ kind: "p", text });
const list = (...items: string[]): DocBlock => ({ kind: "list", items });
const note = (title: string, text: string): DocBlock => ({ kind: "note", title, text });
const code = (title: string, lang: DocCode["lang"], body: string): DocBlock => ({ kind: "code", title, lang, code: body });
const tabs = (...items: DocCode[]): DocBlock => ({ kind: "codeTabs", items });
const table = (head: string[], rows: string[][]): DocBlock => ({ kind: "table", head, rows });
const cards = (items: [string, string, string?][]): DocBlock => ({ kind: "cards", items: items.map(([title, text, href]) => ({ title, text, ...(href && { href }) })) });

export function docPages(base = API_PLACEHOLDER): DocPage[] {
  const auth = `-H "Authorization: Bearer $WORKFORCE_API_KEY"`;
  const json = `-H "Content-Type: application/json"`;
  const tsClient = `import { createClient } from "@workforce/sdk";\n\nconst wf = createClient({ apiKey: process.env.WORKFORCE_API_KEY!, baseUrl: "${base}" });`;
  const pyClient = `import os\nfrom workforce_sdk import Client\n\nwf = Client(api_key=os.environ["WORKFORCE_API_KEY"], base_url="${base}")`;

  return [
    // ---------------- Get started ----------------
    {
      slug: "",
      group: "Get started",
      title: "Introduction",
      description: "Connect your own software to your AI employees: send them messages, place calls, keep their knowledge current and hear about everything they do.",
      sections: [
        {
          id: "what-you-get",
          title: "What you get",
          blocks: [
            p(`Everything your team does in the dashboard rests on building blocks your developers can use too: a REST API at \`${base}/v1\`, signed webhooks that tell your server when something happens, typed SDKs for TypeScript and Python, OAuth for apps other companies connect, and an MCP server for AI assistants.`),
            cards([
              ["REST API", "About 100 endpoints for AI employees, conversations, customers, knowledge, workflows, calls, call lists, broadcasts, the calendar and the wallet.", "/docs/api/employees"],
              ["Webhooks", "Signed HTTPS requests for messages, finished calls, handoffs to people, workflow runs and more.", "/docs/webhooks"],
              ["SDKs", "TypeScript and Python clients with retries, pagination, streaming and webhook verification.", "/docs/sdk-typescript"],
              ["MCP for AI assistants", "Claude, Cursor and other MCP clients can use every endpoint as a tool.", "/docs/mcp"],
            ]),
          ],
        },
        {
          id: "how-it-fits",
          title: "How the pieces fit",
          blocks: [
            list(
              "**Your app calls the API** to act: send a message, start a call, add contacts to a call list, upload a document.",
              "**We call your app** with webhooks when something happens: a customer wrote, a call ended and was analysed, a conversation needs a person.",
              "**Results stay in the dashboard** as well: every conversation and call made through the API shows in the inbox and the call log, so your team sees the same picture.",
            ),
            p("An API key belongs to one workspace and carries only the permissions you give it. Everything the API does is charged to the organization's wallet like any other use."),
          ],
        },
        {
          id: "next",
          title: "Where to go next",
          blocks: [
            cards([
              ["Quick start", "A key and your first answer from an AI employee in a few minutes.", "/docs/quick-start"],
              ["What you can build", "Common integrations and the calls that do them.", "/docs/use-cases"],
              ["Webhooks", "Receive events and check their signatures.", "/docs/webhooks"],
              ["API reference", "Every endpoint with its permission and fields.", "/docs/api/employees"],
            ]),
          ],
        },
      ],
    },
    {
      slug: "quick-start",
      group: "Get started",
      title: "Quick start",
      description: "From no key to an answer from your AI employee in a few minutes.",
      sections: [
        {
          id: "first-message",
          title: "Send your first message",
          blocks: [
            {
              kind: "steps",
              items: [
                { title: "Create an API key", text: "In the dashboard open **Settings > API Keys** and press **Create key**. Give it a name, tick the permissions it needs (for this guide: `employees:read` and `conversations:write`) and copy the key. It starts with `wfk_` and is shown only once." },
                { title: "Keep it in an environment variable", text: "Never put a key in a browser, a mobile app or a git repository.", code: { title: "Terminal", lang: "bash", code: "export WORKFORCE_API_KEY=wfk_..." } },
                { title: "Find an employee", text: "List the workspace's AI employees and copy the `id` of a published one.", code: { title: "Terminal", lang: "bash", code: `curl ${base}/v1/employees \\\n  ${auth}` } },
                {
                  title: "Send it a message",
                  text: "The published version answers. `customer` identifies the person (an email, a phone number or your own id) so the employee remembers them across channels.",
                  code: { title: "Terminal", lang: "bash", code: `curl ${base}/v1/employees/EMPLOYEE_ID/messages \\\n  ${auth} \\\n  ${json} \\\n  -d '{ "message": "What are your opening hours?", "customer": "rahul@example.com" }'` },
                },
                { title: "Continue the conversation", text: "The answer has a `conversationId`. Send it with the next message to stay in the same conversation. Open the dashboard's inbox: the conversation is there, on the `api` channel." },
              ],
            },
          ],
        },
        {
          id: "with-sdk",
          title: "The same with an SDK",
          blocks: [
            tabs(
              { title: "TypeScript", lang: "ts", code: `${tsClient}\n\nconst first = await wf.employees.sendMessage("EMPLOYEE_ID", {\n  message: "What are your opening hours?",\n  customer: "rahul@example.com",\n});\nconsole.log(first.reply?.text);\n\nawait wf.employees.sendMessage("EMPLOYEE_ID", {\n  message: "And on Sunday?",\n  conversationId: first.conversationId,\n});` },
              { title: "Python", lang: "python", code: `${pyClient}\n\nfirst = wf.employees.send_message("EMPLOYEE_ID", message="What are your opening hours?", customer="rahul@example.com")\nprint(first["reply"]["text"])\n\nwf.employees.send_message("EMPLOYEE_ID", message="And on Sunday?", conversation_id=first["conversationId"])` },
            ),
            note("Nothing answers?", "Only a **published** version answers. Publish in the dashboard or with `POST /v1/employees/{id}/publish`. A paused employee, an empty wallet (402) or a missing permission (403) are the other usual causes."),
          ],
        },
      ],
    },
    {
      slug: "use-cases",
      group: "Get started",
      title: "What you can build",
      description: "Common integrations, and the endpoints and events that do each one.",
      sections: [
        {
          id: "uc-conversations",
          title: "Conversations",
          blocks: [
            cards([
              ["AI employee inside your app or website", "`POST /v1/employees/{id}/messages`, or `/messages/stream` for word-by-word replies. Pass `customer` so the employee remembers the person.", "/docs/guides/chat"],
              ["Your support team answers in your own tool", "Subscribe to `human.handoff` and `message.received`, reply with `POST /v1/conversations/{id}/messages`, then resolve.", "/docs/guides/helpdesk"],
              ["Personal answers", "`PUT /v1/customers/{id}/memories/{key}` sets facts like a customer's plan before they call or write; `variables` fill `{{placeholders}}` in the instructions."],
              ["Data requests", "`GET /v1/customers/{id}/export` returns everything kept about a person; `DELETE /v1/customers/{id}/memories` clears it."],
            ]),
          ],
        },
        {
          id: "uc-calls",
          title: "Calls",
          blocks: [
            cards([
              ["Call a lead the moment they sign up", "`POST /v1/employees/{id}/calls` from your signup handler, with the lead's details as `context`.", "/docs/guides/calls"],
              ["Calling campaigns from your CRM", "`POST /v1/call-lists`, add contacts, start. Retries, calling hours and budget are handled for you.", "/docs/guides/calls"],
              ["Connect a salesperson to a lead", "`POST /v1/calls/bridge` rings your salesperson first, then the lead. Inbound calls can ask your server who answers.", "/docs/guides/bridge"],
              ["Call results in your CRM or sheet", "`call.completed` carries the transcript, summary, sentiment, lead status and the fields you asked to extract.", "/docs/call-results"],
            ]),
          ],
        },
        {
          id: "uc-operations",
          title: "Running the employees",
          blocks: [
            cards([
              ["Keep knowledge in step with your docs", "Upload changed documents, delete old ones, wait for `knowledge.document.processed`.", "/docs/guides/knowledge"],
              ["Change instructions from your release process", "`POST /v1/employees/{id}/versions` saves a version (instructions, hours, escalation, call settings); `/publish` makes it live."],
              ["Model, voice and tools", "`PUT /v1/employees/{id}/providers` and `PUT /v1/employees/{id}/tools`; `GET /v1/voices` lists voices."],
              ["Draft employees from a description", "`POST /v1/employees/generate` returns ready settings; `POST /v1/employees` creates it."],
              ["Ask an AI assistant", "Connect Claude or Cursor through MCP and ask: \"Which calls yesterday had hot leads?\"", "/docs/mcp"],
              ["Reports in your own dashboard", "`GET /v1/analytics`, `GET /v1/calls/analytics` and `GET /v1/whatsapp/insights`."],
              ["Book meetings from your own booking page", "`GET /v1/employees/{id}/calendar/availability` for free times, then `POST /v1/employees/{id}/calendar/events`; move or cancel with `/v1/calendar/events/{id}/reschedule` and `/cancel`. Uses the employee's calendar tools and the connected Google Calendar, Cal.com or Calendly."],
              ["Never run out of credit", "`GET /v1/wallet` reads the balance; subscribe to `wallet.low` and `wallet.empty` to alert your team before AI answers stop."],
            ]),
          ],
        },
      ],
    },

    // ---------------- Core concepts ----------------
    {
      slug: "authentication",
      group: "Core concepts",
      title: "Authentication",
      description: "API keys, their permissions (scopes), and how to keep them safe.",
      sections: [
        {
          id: "keys",
          title: "API keys",
          blocks: [
            p("Every request carries an API key in the `Authorization` header. Admins create keys in **Settings > API Keys**; a key works in the one workspace it was made in."),
            code("Header", "http", "Authorization: Bearer wfk_..."),
            table(
              ["Option", "What it does"],
              [
                ["Permissions (scopes)", "What the key may do. A route needing a scope the key lacks answers 403."],
                ["Requests per minute", "A limit per key. Over it the API answers 429 with `Retry-After`."],
                ["IP allowlist", "Only requests from these addresses are accepted."],
                ["Expiry", "The key stops working on this date."],
                ["Rotate", "Makes a new key. The old one keeps working for a grace period you choose, so you can deploy without downtime."],
                ["Revoke", "Stops the key at once."],
              ],
            ),
          ],
        },
        { id: "scopes", title: "Scopes", lead: "Give each key only what its integration needs.", blocks: [table(["Scope", "Allows"], API_SCOPES.map((s) => [`\`${s}\``, API_SCOPE_LABELS[s]]))] },
        {
          id: "security",
          title: "Keeping keys safe",
          blocks: [
            list(
              "Call the API from your server only. A key in a web page or an app can be copied by anyone.",
              "One key per integration, so you can revoke one without breaking the others.",
              "Rotate keys on a schedule and when someone with access leaves.",
              "The developer activity log in Settings shows each key's recent use.",
            ),
            note("Apps used by other companies", "If many of our customers will connect your app, use OAuth instead of asking them to paste a key: see OAuth apps."),
          ],
        },
      ],
    },
    {
      slug: "requests",
      group: "Core concepts",
      title: "Requests and errors",
      description: "Formats, status codes, error bodies and rate limits shared by every endpoint.",
      sections: [
        {
          id: "format",
          title: "Format",
          blocks: [
            list(
              "Send and receive JSON (`Content-Type: application/json`).",
              "Dates are ISO 8601 in UTC, for example `2026-12-18T09:30:00.000Z`.",
              "Identifiers are strings. Phone numbers are in E.164, for example `+919812345678`.",
              "Fields we add in future never break your code: ignore fields you do not know.",
            ),
          ],
        },
        {
          id: "status-codes",
          title: "Status codes",
          blocks: [
            table(
              ["Status", "Meaning", "What to do"],
              [
                ["200 / 201 / 202", "Done / created / accepted and running", "-"],
                ["400", "The request is invalid", "Read `issues`: one entry per field"],
                ["401", "The key is missing, wrong, expired or revoked", "Check the header and the key"],
                ["402", "The wallet is empty or a plan limit is reached", "Add money in Billing"],
                ["403", "The key lacks the scope", "Give the key the scope, or use another key"],
                ["404", "Not found in the key's workspace", "Check the id and the workspace"],
                ["409", "Conflicts with the current state", "The message says why (for example: not published)"],
                ["429", "Too many requests for this key", "Wait `Retry-After` seconds"],
                ["5xx", "Our side", "Retry with the same idempotency key"],
              ],
            ),
          ],
        },
        {
          id: "errors",
          title: "Error body",
          blocks: [
            code("Example", "json", `{\n  "error": {\n    "type": "invalid_request",\n    "message": "message: Required",\n    "issues": [{ "path": "message", "message": "Required" }]\n  }\n}`),
            p("`error.type` is one of `invalid_request`, `authentication_failed`, `permission_denied`, `not_found`, `conflict`, `limit_reached`, `rate_limited`, `organization_suspended` and `server_error`. Branch on `type`; show `message` to people."),
          ],
        },
        {
          id: "headers",
          title: "Response headers",
          blocks: [
            table(
              ["Header", "Meaning"],
              [
                ["`request-id`", "Our id for this request. Quote it when you ask for help."],
                ["`x-ratelimit-limit`", "The key's requests per minute"],
                ["`x-ratelimit-remaining`", "Requests left in this minute"],
                ["`x-ratelimit-reset`", "Seconds until the count starts again"],
                ["`Retry-After`", "On 429: seconds to wait"],
                ["`Idempotent-Replayed`", "`true` when the answer replays an earlier request with the same idempotency key"],
              ],
            ),
          ],
        },
      ],
    },
    {
      slug: "pagination",
      group: "Core concepts",
      title: "Pagination and retries",
      description: "Reading long lists, and retrying safely without doing anything twice.",
      sections: [
        {
          id: "pages",
          title: "Pagination",
          blocks: [
            p("Lists take `limit` (1 to 100, default 20) and `cursor`, and answer `{ data, nextCursor }`, newest first. Pass `nextCursor` as `cursor` for the next page; it is `null` on the last one."),
            code("Terminal", "bash", `curl "${base}/v1/conversations?limit=50&cursor=NEXT_CURSOR" \\\n  ${auth}`),
            tabs(
              { title: "TypeScript", lang: "ts", code: `for await (const conversation of wf.paginate(wf.conversations.list, { employeeId: "EMPLOYEE_ID" }))\n  console.log(conversation.id, conversation.status);` },
              { title: "Python", lang: "python", code: `for conversation in wf.paginate(wf.conversations.list, employee_id="EMPLOYEE_ID"):\n    print(conversation["id"], conversation["status"])` },
            ),
          ],
        },
        {
          id: "idempotency",
          title: "Idempotency",
          blocks: [
            p("Requests that create something (messages, calls, call lists, versions, workflow runs, broadcasts) accept an `Idempotency-Key` header: any unique string up to 200 characters, such as a UUID or your own record id."),
            list(
              "Sending the same key again returns the first answer, with `Idempotent-Replayed: true`, instead of doing the work twice.",
              "A request that failed leaves nothing behind, so it can be sent again with the same key.",
              "Use one key per action you mean to do once, for example `signup-call-<user id>`.",
            ),
            code("Terminal", "bash", `curl ${base}/v1/employees/EMPLOYEE_ID/calls \\\n  ${auth} \\\n  ${json} \\\n  -H "Idempotency-Key: signup-call-8812" \\\n  -d '{ "to": "+919812345678" }'`),
          ],
        },
        {
          id: "retries",
          title: "When to retry",
          blocks: [
            list(
              "**Retry**: network errors, 429 (after `Retry-After`) and 5xx. For writes, only with an idempotency key.",
              "**Do not retry** 400, 401, 402, 403, 404 or 409: they answer the same until something changes.",
              "The SDKs do this for you: they retry reads, and writes with the idempotency key they add.",
            ),
          ],
        },
      ],
    },
    {
      slug: "streaming",
      group: "Core concepts",
      title: "Streaming replies",
      description: "Show the employee's answer word by word as it is written.",
      sections: [
        {
          id: "sse",
          title: "Server-sent events",
          blocks: [
            p("`POST /v1/employees/{id}/messages/stream` takes the same body as `/messages` and answers with server-sent events. Each `data:` line is JSON."),
            table(
              ["Event", "Fields", "Meaning"],
              [
                ["`text`", "`text`", "The next piece of the reply"],
                ["`done`", "`conversationId`, `status`, `handoff`, `message`, `reply`", "The reply is complete. `status` is `held` when people have the conversation (no AI reply)."],
                ["`error`", "`error.type`, `error.message`", "The reply failed"],
              ],
            ),
            code("Events", "http", 'data: {"type":"text","text":"Yes, we open at "}\n\ndata: {"type":"text","text":"9 am."}\n\ndata: {"type":"done","conversationId":"...","status":"answered","handoff":false,"message":{...},"reply":{...}}'),
          ],
        },
        {
          id: "stream-code",
          title: "In code",
          blocks: [
            tabs(
              { title: "TypeScript", lang: "ts", code: `for await (const event of wf.employees.streamMessage("EMPLOYEE_ID", { message: "Hi", customer: "rahul@example.com" })) {\n  if (event.type === "text") process.stdout.write(event.text);\n  if (event.type === "done") console.log("\\nconversation", event.conversationId);\n}` },
              { title: "Python", lang: "python", code: `for event in wf.employees.stream_message("EMPLOYEE_ID", message="Hi", customer="rahul@example.com"):\n    if event["type"] == "text":\n        print(event["text"], end="", flush=True)` },
            ),
            note("In a browser", "Stream from your server and pass the text on to the page (for example over your own SSE or WebSocket). The API key must never reach the browser."),
          ],
        },
      ],
    },

    // ---------------- Webhooks ----------------
    {
      slug: "webhooks",
      group: "Webhooks",
      title: "Webhooks",
      description: "We send your server a signed HTTPS request when something happens, so you never have to poll.",
      sections: [
        {
          id: "setup",
          title: "Set up an endpoint",
          blocks: [
            {
              kind: "steps",
              items: [
                { title: "Make a URL that accepts POST", text: "Public HTTPS, answering any 2xx within 10 seconds. Keep the raw body: you need its exact bytes to check the signature." },
                { title: "Add it", text: "In **Settings > Webhooks** press Add endpoint, or create it with the API (permission `webhooks:write`). Choose the events. Copy the signing secret (`whsec_...`), shown once.", code: { title: "Terminal", lang: "bash", code: `curl ${base}/v1/webhooks \\\n  ${auth} \\\n  ${json} \\\n  -d '{ "url": "https://example.com/webhooks/workforce", "events": ["call.completed", "human.handoff"] }'` } },
                { title: "Send a test", text: "Press **Send test** (or `POST /v1/webhooks/{id}/test`): a `webhook.test` event arrives. Each delivery and its attempts are listed on the endpoint." },
              ],
            },
          ],
        },
        {
          id: "envelope",
          title: "What we send",
          blocks: [
            p("Every event is a POST with this JSON body. `data` is the same object the API returns for that thing: a conversation, a message, a call..."),
            code("Body", "json", `{\n  "id": "...",\n  "type": "call.completed",\n  "createdAt": "2026-12-18T09:30:00.000Z",\n  "workspaceId": "...",\n  "data": { "id": "...", "...": "the call, as GET /v1/calls/{id} returns it" }\n}`),
            table(
              ["Header", "Value"],
              [
                ["`webhook-id`", "The event id, the same on every retry"],
                ["`webhook-timestamp`", "Seconds since 1970 when this attempt was sent"],
                ["`webhook-signature`", "`v1,<signature>`; two, separated by a space, during a secret rotation"],
              ],
            ),
          ],
        },
        {
          id: "delivery",
          title: "Delivery and retries",
          blocks: [
            list(
              "**Answer with any 2xx within 10 seconds.** Queue slow work and answer first.",
              "**Retries**: anything else is tried again after 1 minute, 5 minutes, 30 minutes, 2 hours, 5 hours, 10 hours and 24 hours, then marked failed. Any delivery can be sent again from the dashboard.",
              "**Duplicates** can happen: skip event ids you have already handled.",
              "**Order** is not guaranteed: use `createdAt`, or read the latest state with the API.",
              "**Rotating the secret** keeps the old one valid for a while; both signatures are sent meanwhile.",
            ),
          ],
        },
        {
          id: "manage",
          title: "Manage endpoints with the API",
          blocks: [
            table(
              ["Call", "Does"],
              [
                ["`GET /v1/webhooks`", "List endpoints (`webhooks:read`)"],
                ["`POST /v1/webhooks`", "Create; the answer has the secret, once"],
                ["`PATCH /v1/webhooks/{id}`", "Change the URL, events, description, on or off"],
                ["`DELETE /v1/webhooks/{id}`", "Delete"],
                ["`POST /v1/webhooks/{id}/test`", "Send a `webhook.test` event"],
              ],
            ),
          ],
        },
      ],
    },
    {
      slug: "webhooks/verify",
      group: "Webhooks",
      title: "Verifying signatures",
      description: "Check that a request really came from us before you trust it.",
      sections: [
        {
          id: "scheme",
          title: "How the signature works",
          blocks: [
            p("We follow the Standard Webhooks scheme. The signature is an HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<raw body>`, keyed with the base64-decoded part of your secret after `whsec_`, written in base64 after `v1,`."),
            list(
              "Use the **raw body**, before any JSON parsing: re-serialised JSON will not match.",
              "Reject timestamps more than 5 minutes from now: this stops replays.",
              "Compare in constant time, and accept a match with any of the signatures sent.",
            ),
          ],
        },
        {
          id: "verify-sdk",
          title: "With the SDKs",
          blocks: [
            tabs(
              { title: "Node (Express)", lang: "ts", code: `import express from "express";\nimport { verifyWebhook } from "@workforce/sdk";\n\nconst app = express();\napp.post("/webhooks/workforce", express.text({ type: "*/*" }), async (req, res) => {\n  let event;\n  try {\n    event = await verifyWebhook(req.body, req.headers, process.env.WORKFORCE_WEBHOOK_SECRET!);\n  } catch {\n    return res.sendStatus(400);\n  }\n  res.sendStatus(204);\n  if (event.type === "call.completed") await saveCall(event.data);\n});` },
              { title: "Python (Flask)", lang: "python", code: `import os\nfrom flask import Flask, request\nfrom workforce_sdk import WebhookVerificationError, verify_webhook\n\napp = Flask(__name__)\n\n@app.post("/webhooks/workforce")\ndef workforce():\n    try:\n        event = verify_webhook(request.get_data(), request.headers, os.environ["WORKFORCE_WEBHOOK_SECRET"])\n    except WebhookVerificationError:\n        return "", 400\n    if event["type"] == "message.received":\n        print(event["data"]["text"])\n    return "", 204` },
            ),
          ],
        },
        {
          id: "verify-by-hand",
          title: "Without an SDK",
          blocks: [
            tabs(
              { title: "Node", lang: "ts", code: `import { createHmac, timingSafeEqual } from "node:crypto";\n\nexport function verify(rawBody: string, headers: Record<string, string>, secret: string) {\n  const id = headers["webhook-id"], timestamp = headers["webhook-timestamp"];\n  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) throw new Error("Too old");\n  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");\n  const expected = Buffer.from(createHmac("sha256", key).update(\`\${id}.\${timestamp}.\${rawBody}\`).digest("base64"));\n  const ok = headers["webhook-signature"].split(" ").some((s) => {\n    const given = Buffer.from(s.replace(/^v1,/, ""));\n    return given.length === expected.length && timingSafeEqual(given, expected);\n  });\n  if (!ok) throw new Error("Bad signature");\n  return JSON.parse(rawBody);\n}` },
              { title: "Python", lang: "python", code: `import base64, hashlib, hmac, json, time\n\ndef verify(raw_body: bytes, headers, secret: str):\n    msg_id, ts = headers["webhook-id"], headers["webhook-timestamp"]\n    if abs(time.time() - int(ts)) > 300:\n        raise ValueError("Too old")\n    key = base64.b64decode(secret.removeprefix("whsec_"))\n    expected = base64.b64encode(hmac.new(key, f"{msg_id}.{ts}.".encode() + raw_body, hashlib.sha256).digest()).decode()\n    if not any(hmac.compare_digest(s.removeprefix("v1,"), expected) for s in headers["webhook-signature"].split(" ")):\n        raise ValueError("Bad signature")\n    return json.loads(raw_body)` },
            ),
          ],
        },
      ],
    },
    {
      slug: "webhooks/events",
      group: "Webhooks",
      title: "Events",
      description: "Every event you can subscribe to, and when it is sent.",
      sections: [
        { id: "event-list", title: "All events", blocks: [table(["Event", "Sent when"], WEBHOOK_EVENTS.map((e) => [`\`${e}\``, WEBHOOK_EVENT_LABELS[e]])), p("The fields of each event's `data` are in the API reference, under Webhook events.")] },
        {
          id: "choosing",
          title: "Which to choose",
          blocks: [
            table(
              ["You want to", "Subscribe to"],
              [
                ["Copy finished calls with their analysis into a CRM", "`call.completed`"],
                ["Show a live call board", "`call.started`, `call.completed`"],
                ["Let people take over in your helpdesk", "`human.handoff`, `message.received`, `conversation.completed`"],
                ["Mirror every chat", "`conversation.started`, `message.received`, `message.sent`"],
                ["Know when a campaign finished", "`call_list.completed`, `broadcast.completed`"],
                ["Alert finance before the AI stops", "`wallet.low`, `wallet.empty` (sent to every workspace of the organization)"],
                ["Know when uploaded knowledge is usable", "`knowledge.document.processed`"],
                ["Keep customer records in step", "`customer.updated`"],
                ["Audit what goes live", "`employee.published`"],
                ["Watch automations", "`workflow.started`, `workflow.completed`, `workflow.failed`"],
              ],
            ),
          ],
        },
      ],
    },
    {
      slug: "call-results",
      group: "Webhooks",
      title: "Call results and destinations",
      description: "What we learn from each call, and the places we can send it without any code.",
      sections: [
        {
          id: "analysis",
          title: "What each call carries",
          blocks: [
            p("After a call ends, the employee's analysis runs: a `summary`, `sentiment` and its trend, a `leadStatus`, and the **variables** you asked it to extract. They are on `GET /v1/calls/{id}` and in `call.completed`, which waits for the analysis."),
            p("Variables are set per employee (in the dashboard, or with `postCall.variables` on `POST /v1/employees/{id}/versions`): up to 20, each typed `text`, `number`, `boolean`, `date` or `choice`. Each value is checked against its type, so a number is always a number. One call can override them with `postCall` when you place it."),
            code("Part of a call", "json", `{\n  "summary": "Wants a 2BHK near Baner, budget 90L, visit on Saturday.",\n  "sentiment": "positive",\n  "leadStatus": "hot",\n  "variables": { "budget_lakh": 90, "visit_day": "2026-12-20", "property_type": "2BHK" }\n}`),
          ],
        },
        {
          id: "destinations",
          title: "Destinations",
          blocks: [
            p("A destination sends each finished, analysed call somewhere, with filters (outcome, lead status) and the fields to include. Types: webhook, email, Slack, Google Sheets, CRM, WhatsApp and SMS. Manage them in the dashboard or with `/v1/employees/{id}/destinations`: create, edit, test, list deliveries."),
            note("Webhook endpoint or destination?", "A **webhook endpoint** gets every subscribed event of the workspace. A **destination** belongs to one employee and gets only its finished calls, filtered, in the shape you choose."),
          ],
        },
      ],
    },

    // ---------------- Guides ----------------
    {
      slug: "guides/chat",
      group: "Guides",
      title: "Chat in your app",
      description: "Put an AI employee inside your product, website or mobile app.",
      sections: [
        {
          id: "chat-flow",
          title: "The flow",
          blocks: [
            list(
              "Your front end sends the customer's message to **your** server.",
              "Your server calls `POST /v1/employees/{id}/messages` (or `/stream`) with `customer` and, after the first message, `conversationId`.",
              "Your server passes the reply back to the front end.",
            ),
          ],
        },
        {
          id: "customer",
          title: "Who is talking",
          blocks: [
            p("Pass a stable `customer` value: an email, a phone number or your own user id. Phone numbers and emails match the same person on calls, WhatsApp and web chat, so the employee remembers them everywhere."),
            p("`variables` fill `{{placeholders}}` in the employee's instructions for this conversation, for example the customer's plan. They stay on the conversation for later messages."),
            code("Body", "json", `{\n  "message": "Can I upgrade?",\n  "customer": "user_4821",\n  "variables": { "plan": "Gold", "renewal_date": "2027-01-15" }\n}`),
          ],
        },
        { id: "chat-handoff", title: "When people take over", blocks: [p("If the employee hands the conversation to people, the answer's `status` is `held` and there is no AI reply. Your team answers from the dashboard inbox or from your own tool; their replies arrive as `message.sent` webhooks, which your server shows to the customer.")] },
      ],
    },
    {
      slug: "guides/calls",
      group: "Guides",
      title: "Outbound calls and campaigns",
      description: "Have AI employees call one person, or thousands.",
      sections: [
        {
          id: "one-call",
          title: "Call one person",
          blocks: [
            p("`POST /v1/employees/{id}/calls` (permission `calls:write`) makes the published employee call a number from one of its phone numbers."),
            table(
              ["Field", "Use"],
              [
                ["`to`", "The number to call, E.164"],
                ["`phoneNumberId`", "Which of the employee's numbers to call from; default its first"],
                ["`greeting`", "The first sentence, instead of the employee's"],
                ["`context`", "Up to 10 facts about the lead (`name`, `interest`...) the employee uses and remembers"],
                ["`metadata`", "Your own ids, returned unchanged in `call.completed`"],
                ["`postCall`", "This call's variables, destinations and summary language"],
              ],
            ),
            tabs(
              { title: "TypeScript", lang: "ts", code: `await wf.calls.place("EMPLOYEE_ID", {\n  to: "+919812345678",\n  context: { name: "Rahul", interest: "2BHK in Baner" },\n  metadata: { leadId: "crm_8812" },\n}, { idempotencyKey: "signup-call-crm_8812" });` },
              { title: "Python", lang: "python", code: `wf.calls.place("EMPLOYEE_ID", to="+919812345678",\n               context={"name": "Rahul", "interest": "2BHK in Baner"},\n               metadata={"leadId": "crm_8812"}, idempotency_key="signup-call-crm_8812")` },
            ),
          ],
        },
        {
          id: "call-lists",
          title: "Call lists",
          blocks: [
            p("A call list calls many people within calling hours, with retries, a concurrency limit and a budget."),
            {
              kind: "steps",
              items: [
                { title: "Create", text: "`POST /v1/call-lists` with `name`, `employeeId`, the rows, and settings such as `maxAttempts`, `retryAfterMinutes`, `window` (calling hours), `maxConcurrent` and `skipCalledWithinDays`. `GET /v1/call-lists/estimate` tells you the time and cost first." },
                { title: "Add contacts", text: "`POST /v1/call-lists/{id}/entries` adds more rows at any time, for example from your CRM as leads arrive." },
                { title: "Run it", text: "`/start`, `/pause` and `/cancel`; `/retry` calls the failed contacts again; `PATCH` changes the budget." },
                { title: "Hear the results", text: "`call.completed` for each call and `call_list.completed` when the list is done. `GET /v1/call-lists/{id}` counts contacts per status." },
              ],
            },
          ],
        },
        { id: "consent", title: "Consent", blocks: [p("Promotional calls from Indian 140-series numbers need the person's consent. Record it with `POST /v1/call-consents`, check it with `GET /v1/call-consents/{phone}` and withdraw it with `DELETE`. Calls from those numbers to people without consent are refused.")] },
      ],
    },
    {
      slug: "guides/bridge",
      group: "Guides",
      title: "Bridge calls and routing",
      description: "Connect your salespeople to leads, and let your system decide who answers each inbound call.",
      sections: [
        {
          id: "click-to-call",
          title: "Click to call",
          blocks: [
            p("`POST /v1/calls/bridge` (permission `calls:write`) rings your salesperson from one of your numbers. When they answer, it calls the lead and connects them. Both hear that the call is recorded; each side is recorded on its own channel, so the transcript knows who said what."),
            code("Terminal", "bash", `curl ${base}/v1/calls/bridge \\\n  ${auth} \\\n  ${json} \\\n  -d '{ "phoneNumberId": "NUMBER_ID", "salesperson": "+919800000001", "lead": "+919812345678", "salespersonId": "emp_42" }'`),
            p("`call.completed` for a bridge call waits until the recording is transcribed, and carries `mode`, `metadata`, the transcript of both sides, a summary and a signed `recordingUrl`. Works with Twilio, SignalWire, Telnyx, Plivo, Vonage and Exotel."),
          ],
        },
        {
          id: "routing",
          title: "Inbound routing webhook",
          blocks: [
            p("Turn on **routing: bridge** for a number in the dashboard and give it your URL. For each inbound call, before anyone speaks, we ask your server who takes it:"),
            code("We send", "json", `{ "event": "call.routing", "callId": "...", "from": "+919812345678", "to": "+918000000000", "customer": { "id": "...", "name": "Rahul" } }`),
            code("You answer", "json", `{ "to": "+919800000001", "salespersonId": "emp_42", "metadata": { "team": "north" } }`),
            list(
              "Answer within **2 seconds**. The request is signed like other webhooks, with the number's routing secret.",
              "No answer, an error or a bad number runs the number's fallback: the AI employee answers, or the caller hears a callback message and your team sees a missed call.",
              "Setting a number to bridge is done in the dashboard only.",
            ),
          ],
        },
      ],
    },
    {
      slug: "guides/knowledge",
      group: "Guides",
      title: "Keeping knowledge current",
      description: "Sync your documents, FAQs and policies so employees answer from the latest version.",
      sections: [
        {
          id: "sync",
          title: "Sync documents",
          blocks: [
            {
              kind: "steps",
              items: [
                { title: "Create a source", text: "`POST /v1/knowledge/sources` once per collection, for example \"Policies\". Names are unique in the workspace." },
                { title: "Upload", text: "`POST /v1/knowledge/sources/{id}/documents` with the file name and its content in base64 (up to 10 MB)." },
                { title: "Wait for processing", text: "Subscribe to `knowledge.document.processed`: its status is ready or failed." },
                { title: "Replace old versions", text: "`DELETE /v1/knowledge/documents/{id}` removes the outdated document, so answers never mix versions." },
              ],
            },
            tabs(
              { title: "TypeScript", lang: "ts", code: `import { readFile } from "node:fs/promises";\n\nconst file = await readFile("refund-policy.pdf");\nawait wf.knowledge.uploadDocument("SOURCE_ID", { name: "refund-policy.pdf", content: file.toString("base64") });` },
              { title: "Python", lang: "python", code: `with open("refund-policy.pdf", "rb") as f:\n    wf.knowledge.upload_document("SOURCE_ID", name="refund-policy.pdf", content=f.read())` },
            ),
          ],
        },
        { id: "search", title: "Search", blocks: [p("`POST /v1/knowledge/search` searches by meaning, the way employees do: useful to check what an employee would find for a question.")] },
      ],
    },
    {
      slug: "guides/helpdesk",
      group: "Guides",
      title: "Handoff to your helpdesk",
      description: "Let your support team take over conversations from their own tool.",
      sections: [
        {
          id: "helpdesk-flow",
          title: "The flow",
          blocks: [
            {
              kind: "steps",
              items: [
                { title: "Hear about handoffs", text: "Subscribe to `human.handoff`: the employee decided a person should help (the customer asked, or a rule matched). Create a ticket in your tool." },
                { title: "Follow the conversation", text: "`message.received` brings the customer's new messages; `GET /v1/conversations/{id}` has the whole history." },
                { title: "Take it over", text: "`POST /v1/conversations/{id}/take-over` silences the AI at once, or `POST /v1/conversations/{id}/assign` with an agent's email gives it to a member of your organization (`email: null` puts it back in the queue). Permission `conversations:reply`." },
                { title: "Reply as a person", text: "`POST /v1/conversations/{id}/messages` with the agent's text. It is sent to the customer on their channel, and the AI stays quiet. On WhatsApp you can add `media` (an https link and its kind) to send a file." },
                { title: "Close or hand back", text: "`POST /v1/conversations/{id}/resolve` when done (`conversation.completed` confirms it), or `POST /v1/conversations/{id}/return-to-ai` to let the AI answer the next message." },
              ],
            },
          ],
        },
      ],
    },

    // ---------------- Tools ----------------
    {
      slug: "sdk-typescript",
      group: "Tools",
      title: "TypeScript SDK",
      description: "`@workforce/sdk`: typed and dependency-free, for Node 18+, Deno, Bun and edge runtimes. MIT licensed.",
      sections: [
        { id: "ts-setup", title: "Set up", blocks: [code("Terminal", "bash", "pnpm add @workforce/sdk"), code("client.ts", "ts", tsClient), p("Options: `apiKey`, `baseUrl`, `maxRetries` (default 2) and `fetch` (your own, for tests or proxies).")] },
        {
          id: "ts-methods",
          title: "Methods",
          blocks: [
            p("One method per endpoint, grouped like the API reference: `employees`, `conversations`, `customers`, `knowledge`, `workflows`, `executions`, `tools`, `analytics`, `calls`, `callLists`, `broadcasts`, `destinations`, `webhooks`, `calendar`, `wallet`, `callConsents`, `phoneNumbers`, `demoLinks` and `voices`. Every request and answer is typed from the API's contract."),
            code("Examples", "ts", `const employees = await wf.employees.list({ status: "active" });\nawait wf.customers.setMemory("CUSTOMER_ID", "plan", { value: "Gold" });\nconst run = await wf.workflows.start("WORKFLOW_ID", { input: { leadId: "8812" } });\nconst hook = await wf.webhooks.create({ url: "https://example.com/hooks", events: ["call.completed"] });`),
          ],
        },
        {
          id: "ts-errors",
          title: "Errors and retries",
          blocks: [
            code("Errors", "ts", `import { WorkforceError } from "@workforce/sdk";\n\ntry {\n  await wf.employees.publish("EMPLOYEE_ID");\n} catch (err) {\n  if (err instanceof WorkforceError) console.log(err.status, err.type, err.issues, err.requestId);\n}`),
            p("Reads, and writes with an idempotency key (the SDK adds one), are retried after network errors, 429 (honouring `Retry-After`) and 5xx. Pass `{ idempotencyKey }` as the last argument to use your own."),
          ],
        },
      ],
    },
    {
      slug: "sdk-python",
      group: "Tools",
      title: "Python SDK",
      description: "`workforce-sdk`: the standard library only, Python 3.9+. MIT licensed.",
      sections: [
        { id: "py-setup", title: "Set up", blocks: [code("Terminal", "bash", "pip install workforce-sdk"), code("client.py", "python", pyClient), p("Options: `api_key`, `base_url`, `max_retries` (default 2) and `timeout` (seconds, default 120).")] },
        {
          id: "py-methods",
          title: "Methods",
          blocks: [
            p("The same methods as TypeScript with Python names: `wf.employees.send_message`, `wf.call_lists.add_entries`, `wf.customers.set_memory`. Keyword arguments use Python names (`employee_id`, `time_zone`); the SDK sends the API's names. Answers are plain dicts."),
            code("Examples", "python", `answer = wf.employees.send_message("EMPLOYEE_ID", message="Hi", customer="rahul@example.com")\nwf.calls.place("EMPLOYEE_ID", to="+919812345678")\nfor call in wf.paginate(wf.calls.list):\n    print(call["id"], call["status"])`),
          ],
        },
        { id: "py-errors", title: "Errors", blocks: [code("Errors", "python", `from workforce_sdk import WorkforceError\n\ntry:\n    wf.employees.publish("EMPLOYEE_ID")\nexcept WorkforceError as err:\n    print(err.status, err.type, err.issues, err.request_id)`)] },
      ],
    },
    {
      slug: "mcp",
      group: "Tools",
      title: "MCP server",
      description: "Let Claude, Cursor, VS Code and other AI assistants work with your AI employees through the Model Context Protocol.",
      sections: [
        {
          id: "mcp-what",
          title: "What it is",
          blocks: [
            p(`The API is also an MCP server at \`${base}/mcp\`. Every \`/v1\` endpoint is an MCP tool, with the same permissions as the key or OAuth token used, so an assistant can list calls, read a conversation, update a customer's memory or start a call list when you ask it to. Streaming a reply and uploading a document are the only endpoints that are not tools.`),
            p("New endpoints become tools by themselves: the tool list is built from the same contract as the API reference. Tool names are the operation names in snake case, for example `list_calls`, `get_conversation`, `place_call`."),
          ],
        },
        {
          id: "mcp-remote",
          title: "Connect a remote MCP client",
          lead: "For clients that add servers by URL. Sign-in happens with OAuth: no key to copy.",
          blocks: [
            {
              kind: "steps",
              items: [
                { title: "Add the server", text: `In your client, add an MCP server of type HTTP with the address \`${base}/mcp\`.`, code: { title: "Claude Code", lang: "bash", code: `claude mcp add --transport http workforce ${base}/mcp` } },
                { title: "Approve the connection", text: "The client opens the dashboard's Connect page. Choose the workspace and the permissions to give, and approve." },
                { title: "Ask", text: "The client gets a token valid for 90 days in that workspace. It shows under Settings > API Keys, where you can revoke it." },
              ],
            },
          ],
        },
        {
          id: "mcp-local",
          title: "Connect with an API key (local)",
          lead: "For clients that start servers as a local command, such as Claude Desktop and Cursor.",
          blocks: [
            p("`@workforce/mcp` relays a local stdio MCP client to the server. It needs an API key and your API address."),
            code("claude_desktop_config.json / .cursor/mcp.json", "json", `{\n  "mcpServers": {\n    "workforce": {\n      "command": "npx",\n      "args": ["-y", "@workforce/mcp"],\n      "env": {\n        "WORKFORCE_API_KEY": "wfk_...",\n        "WORKFORCE_BASE_URL": "${base}"\n      }\n    }\n  }\n}`),
          ],
        },
        {
          id: "mcp-prompts",
          title: "Things to ask",
          blocks: [
            list(
              "\"Which calls yesterday ended with a hot lead? Summarise each in one line.\"",
              "\"Show the last conversation with rahul@example.com and what we remember about him.\"",
              "\"Add these 20 numbers to the Diwali offer call list and start it.\"",
              "\"Why did the last three runs of the onboarding workflow fail?\"",
              "\"Change the receptionist's working hours to 9 to 6, Monday to Saturday, as a new version.\"",
            ),
          ],
        },
        {
          id: "mcp-safety",
          title: "Safety",
          blocks: [
            list(
              "An assistant can do whatever its key allows. Start with read-only scopes (`*:read`) and add write scopes only when you need them.",
              "Use a separate key for each assistant, so you can see its activity in the developer log and revoke it alone.",
              "Calls, messages and broadcasts started by an assistant are real and charged like any other.",
            ),
          ],
        },
      ],
    },
    {
      slug: "oauth",
      group: "Tools",
      title: "OAuth apps",
      description: "Let your app connect to a customer's workspace without asking them to paste an API key.",
      sections: [
        {
          id: "oauth-flow",
          title: "The flow",
          blocks: [
            p("We support OAuth 2.0 authorization code with PKCE (`S256`) and dynamic client registration. The discovery document is at `/.well-known/oauth-authorization-server` on the API."),
            {
              kind: "steps",
              items: [
                { title: "Register your app", text: "`POST /oauth/register` with `client_name` and one to five `redirect_uris` (https, or http on localhost) returns a `client_id`." },
                { title: "Send the customer to approve", text: "Open the dashboard's `/connect` page with your `client_id`, `redirect_uri`, the `scope` you need and a PKCE `code_challenge`. The customer picks a workspace and approves the permissions." },
                { title: "Exchange the code", text: "`POST /oauth/token` with `grant_type=authorization_code`, the code and your `code_verifier` returns an access token." },
                { title: "Call the API", text: "Use the token like an API key: `Authorization: Bearer <token>`. It works in the approved workspace, with the approved scopes, for 90 days; the customer can revoke it under API Keys." },
              ],
            },
          ],
        },
      ],
    },
    {
      slug: "no-code",
      group: "Tools",
      title: "Zapier, Make, n8n and GoHighLevel",
      description: "Connect without writing code, through webhooks and the API.",
      sections: [
        {
          id: "no-code-how",
          title: "How it works",
          blocks: [
            list(
              "**Receive**: add a webhook destination (or a webhook endpoint) with the URL your tool gives you, for example a Zapier \"Catch Hook\" or an n8n Webhook node.",
              "**Act**: an HTTP action in your tool calls `/v1` with your API key as a Bearer header, for example to add a contact to a call list or ring a salesperson with a bridge call.",
              "Ready-made n8n and Make scenarios for `call.completed`, and step-by-step setups for Zapier and GoHighLevel, are on the dashboard's Developer page.",
            ),
          ],
        },
      ],
    },
  ];
}

export const DOC_GROUPS = ["Get started", "Core concepts", "Tools", "Webhooks", "Guides"] as const;

/** Every section of every page, in order: for the Word document. */
export const apiGuide = (base = API_PLACEHOLDER): DocSection[] =>
  docPages(base).flatMap((page) => page.sections.map((s, i) => ({ ...s, title: i === 0 ? `${page.title}: ${s.title}` : s.title, lead: i === 0 ? page.description : s.lead })));

const fence = (c: DocCode) => `\`\`\`${c.lang}\n${c.code}\n\`\`\``;
const mdTable = (head: string[], rows: string[][]) =>
  [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map((c) => c.replace(/\|/g, "\\|")).join(" | ")} |`)].join("\n");

const blockMarkdown = (b: DocBlock): string => {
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

/** One page as Markdown: for "Copy page" and for AI assistants. */
export const pageMarkdown = (page: DocPage) =>
  [`# ${page.title}`, page.description, ...page.sections.map((s) => [`## ${s.title}`, ...(s.lead ? [s.lead] : []), ...s.blocks.map(blockMarkdown)].join("\n\n"))].join("\n\n") + "\n";
