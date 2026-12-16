# Manual Testing Checklist

AI Workforce OS (Avoxbot), Phases 0-18. Run on local or staging, never production.

**Setup:** `pnpm infra:up`, `pnpm db:migrate`, `pnpm dev`; an Admin and a Member in one organization; a second organization for isolation tests; files from `apps/api/src/fixtures`; Stripe sandbox card 4242 4242 4242 4242.

Tester: ________  Date: ________  Environment / commit: ________

## Sign-in, organizations and workspaces

_Status in STATUS.md: Implemented; real sign-up and organization flow not yet confirmed by a person_

### TC-AUTH-01: Sign up and reach the dashboard

- **Preconditions:** `BETTER_AUTH_SECRET` set; `RESEND_*` set, or read the emailed link in the API log
- **Test data:** New email, strong password
- **Steps:**
  1. Open the dashboard URL.
  2. Click Sign up; enter name, email and the password twice; open the link in the email and confirm with the password.
  3. On "Choose an organization" create organization "QA Org".
  4. Watch the Network tab for GET /workspaces.
- **Expected frontend:** Dashboard home loads with workspace "Default".
- **Expected backend:** Organization row and workspace created once.
- **Expected API response:** GET /workspaces 200, array with Default.
- **Expected database change:** User, Organization, Member (owner), Workspace(name Default).
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-AUTH-02: Signed-out API access is refused

- **Preconditions:** API running
- **Test data:** -
- **Steps:**
  1. Run: curl -i http://localhost:4000/workspaces
- **Expected frontend:** -
- **Expected backend:** member() rejects.
- **Expected API response:** 401.
- **Expected database change:** None.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-AUTH-03: Member cannot create a workspace

- **Preconditions:** User with role org:member
- **Test data:** Name "X"
- **Steps:**
  1. Settings > General > Workspaces.
  2. Check the New workspace field is absent; send POST /workspaces with the member's token.
- **Expected frontend:** Text "Only organization admins can create workspaces."
- **Expected backend:** admin() rejects.
- **Expected API response:** 403.
- **Expected database change:** No row.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-AUTH-04: Expired session

- **Preconditions:** Signed in
- **Test data:** -
- **Steps:**
  1. Sign out in another tab (or end this session from another browser in Settings > General > Profile).
  2. Click any page.
- **Expected frontend:** Redirect to /sign-in.
- **Expected backend:** -
- **Expected API response:** 401 on API calls.
- **Expected database change:** None.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-NEG-01: Tenant isolation

- **Preconditions:** Two organizations
- **Test data:** Employee id of Org A
- **Steps:**
  1. As Org B, GET /workspaces/<B ws>/employees/<A employee id>.
- **Expected frontend:** -
- **Expected backend:** Filtered by organizationId.
- **Expected API response:** 404.
- **Expected database change:** None.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-NEG-03: Database down

- **Preconditions:** Running API
- **Test data:** -
- **Steps:**
  1. pnpm infra:down; curl /health.
- **Expected frontend:** Pages show "Something went wrong" with Try again.
- **Expected backend:** Health check fails.
- **Expected API response:** /health 503 degraded.
- **Expected database change:** -
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-NEG-04: Missing environment variable

- **Preconditions:** -
- **Test data:** Remove BETTER_AUTH_SECRET
- **Steps:**
  1. Restart the API.
- **Expected frontend:** -
- **Expected backend:** Startup throws "BETTER_AUTH_SECRET is missing or shorter than 32 characters in .env".
- **Expected API response:** Process exits.
- **Expected database change:** -
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## AI employees (create, version, publish, pause, archive, duplicate)

_Status in STATUS.md: Implemented and verified (API tests); dashboard verified with Clerk stubbed_

### TC-EMP-01: Create an employee

- **Preconditions:** Admin, plan allows another employee
- **Test data:** Name Ava, Role Customer support agent, Language English
- **Steps:**
  1. Employees > New employee.
  2. Fill Name and Role; leave others default.
  3. Click Create employee.
- **Expected frontend:** Toast "Ava created"; employee page shows Draft, version 1.
- **Expected backend:** Zod validation, limit check, transaction.
- **Expected API response:** 201 with id, status DRAFT.
- **Expected database change:** AIEmployee + AIEmployeeVersion(number 1).
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-EMP-02: Required fields

- **Preconditions:** Admin
- **Test data:** Empty Name
- **Steps:**
  1. New employee, clear Name, Create employee.
- **Expected frontend:** Field error "Name is required".
- **Expected backend:** Validation fails.
- **Expected API response:** 400 issues[0].path = ["name"].
- **Expected database change:** No row.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-EMP-03: Edit creates a new version, publish moves the pointer

- **Preconditions:** Employee v1 published
- **Test data:** Change Personality
- **Steps:**
  1. Edit > change text > Save as version 2.
  2. Check banner (v2 not live).
  3. Publish v2.
- **Expected frontend:** Toasts "Version 2 saved", "Version 2 published".
- **Expected backend:** Version appended; release logged.
- **Expected API response:** 200.
- **Expected database change:** AIEmployeeVersion 2; publishedVersionId -> v2; EmployeeRelease(publish).
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-EMP-04: Plan limit (billing on)

- **Preconditions:** Stripe configured, organization on Free with 1 employee
- **Test data:** -
- **Steps:**
  1. New employee > Create.
- **Expected frontend:** Error toast explaining the limit.
- **Expected backend:** Limiter refuses.
- **Expected API response:** 402.
- **Expected database change:** No row.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-EMP-05: Archive and restore

- **Preconditions:** Admin
- **Test data:** -
- **Steps:**
  1. Employees > row menu > Archive > confirm.
  2. Archived tab > Restore.
- **Expected frontend:** Toasts archived/restored; moves between tabs.
- **Expected backend:** Status change.
- **Expected API response:** 200.
- **Expected database change:** status ARCHIVED then previous.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Test chat and the agent runtime

_Status in STATUS.md: Implemented and verified (real OpenRouter reply through the API); chat page not yet tried in a browser_

### TC-CHAT-01: Streamed reply

- **Preconditions:** Employee exists, OPENROUTER_API_KEY set
- **Test data:** "Hello, what can you do?"
- **Steps:**
  1. Employee > Test chat.
  2. Send the message.
  3. Network tab: POST .../messages, type eventsource.
- **Expected frontend:** Text appears progressively; conversation listed under Past conversations.
- **Expected backend:** runTurn, model call, save.
- **Expected API response:** 200 SSE: text events then done.
- **Expected database change:** Conversation + 2 ConversationMessage rows, AiUsage row.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-CHAT-02: Provider failure saves nothing

- **Preconditions:** Invalid OPENROUTER_API_KEY
- **Test data:** "Hi"
- **Steps:**
  1. Send a message.
- **Expected frontend:** Error message in the chat.
- **Expected backend:** AIProviderError auth.
- **Expected API response:** error event on 200 stream.
- **Expected database change:** No new messages.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-CHAT-03: Memory across conversations

- **Preconditions:** Customer field available
- **Test data:** Customer rahul@example.com; "My name is Rahul, budget around 50,000"
- **Steps:**
  1. Send with the customer id.
  2. New conversation, same customer: "What do you remember about me?"
  3. Open Customers > Rahul.
- **Expected frontend:** Reply recalls name/budget; customer page lists facts.
- **Expected backend:** Background extraction.
- **Expected API response:** -
- **Expected database change:** CustomerMemory name=Rahul, budget=50000.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-CHAT-04: Member cannot send

- **Preconditions:** Member role
- **Test data:** -
- **Steps:**
  1. Open Test chat.
- **Expected frontend:** "Only organization admins can send test messages."
- **Expected backend:** -
- **Expected API response:** 403 if forced.
- **Expected database change:** None.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-NEG-02: Network failure

- **Preconditions:** Signed in
- **Test data:** -
- **Steps:**
  1. DevTools > Network > Offline; send a chat message.
- **Expected frontend:** "Cannot reach the server. Check your connection and try again."
- **Expected backend:** -
- **Expected API response:** -
- **Expected database change:** None.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Knowledge base (RAG)

_Status in STATUS.md: Implemented and verified through the API with real models; pages not yet tried in a browser_

### TC-KB-01: Upload and process a PDF

- **Preconditions:** Admin, OPENROUTER key
- **Test data:** apps/api/src/fixtures/pricing.pdf
- **Steps:**
  1. Knowledge > New source "Pricing".
  2. Open it, drop the PDF, click Upload.
  3. Wait for status Ready.
- **Expected frontend:** Status goes Uploaded, now processing -> Ready; Passages count > 0.
- **Expected backend:** Job parses, chunks, embeds.
- **Expected API response:** 201 then document READY.
- **Expected database change:** KnowledgeDocument READY, KnowledgeChunk + Embedding rows.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-KB-02: Answer with citation

- **Preconditions:** TC-KB-01 done; source attached to the employee
- **Test data:** "What is the enterprise plan price?"
- **Steps:**
  1. Employee > Knowledge & tools > attach Pricing.
  2. Test chat: ask the question.
- **Expected frontend:** Reply states the price and shows pricing.pdf page 2 as source (LIVE test saw $499/month).
- **Expected backend:** retrieve() before the model.
- **Expected API response:** done event with sources.
- **Expected database change:** ConversationMessage.sources set.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-KB-03: Reject wrong file type / size

- **Preconditions:** Admin
- **Test data:** .exe file or 11 MB PDF
- **Steps:**
  1. Try to upload.
- **Expected frontend:** File refused or Upload failed.
- **Expected backend:** Body limit / type check.
- **Expected API response:** 400 or 413.
- **Expected database change:** No document.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-KB-04: Test retrieval

- **Preconditions:** READY document
- **Test data:** Question
- **Steps:**
  1. Knowledge > Test retrieval > Search.
- **Expected frontend:** Ranked passages with document and page.
- **Expected backend:** Vector search filtered by tenant.
- **Expected API response:** 200 results.
- **Expected database change:** None.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Customers and persistent memory

_Status in STATUS.md: Implemented and verified (API, real models); pages not yet tried in a browser_

### TC-MEM-01: Edit, delete, clear, export memory

- **Preconditions:** Admin, customer with memories
- **Test data:** New value
- **Steps:**
  1. Customers > customer > Memories > Edit > save.
  2. Delete one memory.
  3. Export JSON.
  4. Clear memory > confirm.
- **Expected frontend:** Toasts; file customer-<id>.json downloads; memory empty after clear.
- **Expected backend:** Audit rows without values.
- **Expected API response:** 200/204.
- **Expected database change:** CustomerMemory changed; CustomerAuditLog rows.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-MEM-02: Card numbers refused

- **Preconditions:** Admin
- **Test data:** 4242 4242 4242 4242
- **Steps:**
  1. Edit a memory value to a card number.
- **Expected frontend:** Field error.
- **Expected backend:** Validation.
- **Expected API response:** 400.
- **Expected database change:** Unchanged.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Tools (calendar booking, email, HTTP request, webhook)

_Status in STATUS.md: Implemented and verified (meeting booking with a real model); Tools card not yet tried in a browser_

### TC-TOOLS-01: Book a meeting via chat

- **Preconditions:** calendar_book_meeting granted
- **Test data:** "Book me a meeting tomorrow at 3 PM"
- **Steps:**
  1. Grant the tool (Save tools).
  2. Test chat: send the message.
- **Expected frontend:** Reply confirms; tool line shown.
- **Expected backend:** Executor validates and books.
- **Expected API response:** -
- **Expected database change:** CalendarEvent at 15:00 employee time zone; ToolExecution SUCCEEDED.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-TOOLS-02: HTTP host allowlist

- **Preconditions:** http_request granted with allowed host api.example.com
- **Test data:** Ask to call another host
- **Steps:**
  1. Chat asking to fetch https://other.example.org.
- **Expected frontend:** Model reports it cannot.
- **Expected backend:** DENIED/FAILED.
- **Expected API response:** -
- **Expected database change:** ToolExecution not SUCCEEDED.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Voice calls (inbound/outbound, transfer to a person)

_Status in STATUS.md: Implemented; passes with a simulated Twilio stream. A real phone call has not happened yet_

### TC-VOICE-01: Inbound call end to end

- **Preconditions:** Provider keys, Deepgram, ElevenLabs, PUBLIC_URL, employee published
- **Test data:** Call the number
- **Steps:**
  1. Channels > Phone > Add a number.
  2. Call it from a verified phone; ask a question; ask for a meeting.
  3. Hang up; open Recent calls.
- **Expected frontend:** Greeting spoken; answers; call listed with transcript.
- **Expected backend:** Webhook verified, stream, runTurn.
- **Expected API response:** TwiML/TeXML Connect Stream.
- **Expected database change:** Call COMPLETED, CallTranscript, Conversation(voice).
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-VOICE-02: Voice disabled without keys

- **Preconditions:** No DEEPGRAM_API_KEY
- **Test data:** -
- **Steps:**
  1. Add a number or place a call.
- **Expected frontend:** Error naming what is missing.
- **Expected backend:** Config check.
- **Expected API response:** 503.
- **Expected database change:** None.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Channels: web chat widget, WhatsApp, email

_Status in STATUS.md: Implemented; widget checked in a headless browser; no real WhatsApp message or Resend mail yet_

### TC-CHAN-01: Web chat widget

- **Preconditions:** Web chat enabled and saved
- **Test data:** "Hi"
- **Steps:**
  1. Channels > Web chat > Open preview (/chat/<key>/demo).
  2. Open the launcher; send a message; reload.
- **Expected frontend:** Greeting, streamed reply, history kept after reload.
- **Expected backend:** Session token, runTurn(web_chat).
- **Expected API response:** 200 SSE.
- **Expected database change:** ChannelMessage rows, Conversation(web_chat).
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-CHAN-02: Website not allowed

- **Preconditions:** Allowed websites list set
- **Test data:** Embed on another domain
- **Steps:**
  1. Load the widget from an unlisted origin.
- **Expected frontend:** Chat does not start.
- **Expected backend:** Origin check.
- **Expected API response:** 403.
- **Expected database change:** None.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-CHAN-03: WhatsApp message

- **Preconditions:** Provider configured, webhook URL registered, number saved
- **Test data:** Send "Hello" from WhatsApp
- **Steps:**
  1. Send message.
  2. Open Message log.
- **Expected frontend:** Reply arrives on the phone; log shows RECEIVED/ANSWERED and SENT/DELIVERED.
- **Expected backend:** Signature check, job.
- **Expected API response:** 200 to provider.
- **Expected database change:** ChannelMessage inbound/outbound.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Conversations inbox, human handoff and Copilot

_Status in STATUS.md: Implemented and verified (API); inbox pages not yet tried in a browser_

### TC-INBOX-01: Handoff and take over

- **Preconditions:** Escalation enabled on the employee
- **Test data:** "Can I talk to a human?"
- **Steps:**
  1. Test chat: send the message.
  2. Conversations > Queue > open it > Take over.
  3. Reply; Return to AI; Resolve.
- **Expected frontend:** Queue badge increments; toasts; statuses change.
- **Expected backend:** Handoff row, status transitions.
- **Expected API response:** 200 each; 409 if moved.
- **Expected database change:** Conversation status, Handoff timestamps, AGENT message.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-INBOX-02: Copilot suggestion

- **Preconditions:** Conversation with messages
- **Test data:** -
- **Steps:**
  1. Conversation > Copilot > Suggest > Use this reply.
- **Expected frontend:** Summary, reply, next action, citations shown.
- **Expected backend:** Copilot call.
- **Expected API response:** 201.
- **Expected database change:** CopilotSuggestion with usedInMessageId.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Workflows (visual journey builder)

_Status in STATUS.md: Implemented and verified (example runs end to end with fakes; editor checked in headless Edge)_

### TC-WF-01: Create, publish and run the example

- **Preconditions:** Employee published with calendar tool
- **Test data:** Lead JSON
- **Steps:**
  1. Workflows > New workflow > Example.
  2. Fix any Checks; Publish.
  3. Runs > Trigger data { "name":"Test","phone":"+1..." } > Run now.
- **Expected frontend:** Run appears; steps colour by status.
- **Expected backend:** Engine claims and advances.
- **Expected API response:** 202 { executionId }.
- **Expected database change:** WorkflowExecution, WorkflowStepExecution rows.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-WF-02: Invalid graph cannot publish

- **Preconditions:** Admin
- **Test data:** Disconnected step
- **Steps:**
  1. Add a step without connecting it; Publish.
- **Expected frontend:** Checks list the issue; publish refused.
- **Expected backend:** validateWorkflow.
- **Expected API response:** 400 with issues.
- **Expected database change:** No pointer change.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Quality control (evaluators, grading, datasets)

_Status in STATUS.md: Implemented and verified with a fake model; pages and LLM graders not yet run for real_

### TC-QA-01: Evaluate now

- **Preconditions:** Admin, conversation exists
- **Test data:** -
- **Steps:**
  1. Conversation > Quality > Evaluate now; wait; refresh.
- **Expected frontend:** Results with scores and findings.
- **Expected backend:** Job runs graders.
- **Expected API response:** 202.
- **Expected database change:** Evaluation + EvaluationResult rows.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Continuous improvement and rollouts

_Status in STATUS.md: Implemented and verified with a fake model; pages and proposal prompt not yet run for real_

### TC-IMP-01: Rollout and rollback

- **Preconditions:** Employee with v1 live, v2 saved
- **Test data:** Share 10%
- **Steps:**
  1. Releases > Start rollout v2 10%.
  2. Change share; Promote.
  3. Roll back to v1.
- **Expected frontend:** Panel shows progress; toasts.
- **Expected backend:** Rollout rows; releases.
- **Expected API response:** 201/200.
- **Expected database change:** EmployeeRollout, EmployeeRelease rows.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Model routing and provider settings (BYO keys)

_Status in STATUS.md: Implemented and verified against fakes; no new provider called against its real API yet_

### TC-ROUTE-01: Connect and test a provider

- **Preconditions:** AI_CREDENTIALS_KEY set
- **Test data:** Valid OpenAI key
- **Steps:**
  1. Settings > AI Providers > LLM > Connect > fill > Connect.
  2. Test connection.
- **Expected frontend:** Card shows hint (last 4) and test status.
- **Expected backend:** Sealed, cheap test call.
- **Expected API response:** 201; test result.
- **Expected database change:** ProviderConnection (encrypted), ProviderAuditLog.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-ROUTE-02: No server secret

- **Preconditions:** AI_CREDENTIALS_KEY empty
- **Test data:** -
- **Steps:**
  1. Try to connect a provider.
- **Expected frontend:** Message that credentials cannot be stored.
- **Expected backend:** -
- **Expected API response:** 503.
- **Expected database change:** None.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Billing, plans and usage limits

_Status in STATUS.md: Implemented and verified with a fake Stripe API; no real Stripe account used yet_

### TC-BILL-01: Upgrade with Stripe sandbox

- **Preconditions:** Stripe test keys, prices, webhook registered
- **Test data:** Card 4242 4242 4242 4242
- **Steps:**
  1. Billing > Plan > Upgrade to Starter > pay.
  2. Return to Billing.
- **Expected frontend:** Plan shows Starter.
- **Expected backend:** Webhook verified, subscription read.
- **Expected API response:** Checkout { url }.
- **Expected database change:** BillingAccount plan starter.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Developer API, API keys and webhooks

_Status in STATUS.md: Implemented and verified (SDKs against the API); settings pages not yet tried in a browser; SDKs not published_

### TC-DEV-01: Create key and call /v1

- **Preconditions:** Admin
- **Test data:** All permissions
- **Steps:**
  1. Settings > API Keys > Create key; copy secret.
  2. curl $API/v1/employees -H "Authorization: Bearer wfk_..."
- **Expected frontend:** Secret shown once.
- **Expected backend:** Hash stored.
- **Expected API response:** 200 { data, nextCursor }.
- **Expected database change:** ApiKey row (hash only).
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

### TC-DEV-02: Missing scope / bad key

- **Preconditions:** Key without employees:write
- **Test data:** -
- **Steps:**
  1. POST /v1/employees with that key; then with a wrong key.
- **Expected frontend:** -
- **Expected backend:** Scope check.
- **Expected API response:** 403 permission_denied; 401 authentication_failed.
- **Expected database change:** None.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## AI Employee Marketplace

_Status in STATUS.md: Implemented and verified by tests; pages not yet tried in a browser; paid listings are metadata only_

### TC-MKT-01: Publish, review, install

- **Preconditions:** Two organizations; a platform admin with "Marketplace reviewer" on (Platform > Admins)
- **Test data:** Listing from an employee
- **Steps:**
  1. Org A: Marketplace > Publishing > New listing > Submit.
  2. Reviewer (platform sign-in): Platform > Marketplace review > Approve.
  3. Org B: Browse > listing > Install (approve tools, accept).
- **Expected frontend:** Install creates a draft employee in Org B.
- **Expected backend:** Scan, review, install.
- **Expected API response:** 201.
- **Expected database change:** MarketplaceListing/Version/Install, AIEmployee in Org B.
- **Actual result:** ______________________
- [ ] Pass  [ ] Fail

## Summary

| Total | Passed | Failed | Blocked |
|---|---|---|---|
| 42 |  |  |  |
