# Decisions and traps

Why things are the way they are. Add an entry when a choice would otherwise be re-argued or a
problem re-discovered.

## Decisions

- **Versioning is append-only.** Saving an employee inserts a new `AiEmployeeVersion`; nothing
  updates a version. "Live" is a pointer (`publishedVersionId`) moved only by Publish. Rollback is
  publishing an older version. This is how "do not overwrite production configuration" is met.
- **Status is separate from versions.** DRAFT means never published. The status endpoint accepts
  ACTIVE, PAUSED, ARCHIVED; restoring an unpublished employee returns it to DRAFT.
- **Roles: members read, `org:admin` writes.** Our reading of "basic roles"; owner and admin both count
  as admin, no custom permissions. Change in `guards()` if members should edit.
- **Users, organizations, members and roles are in our own database**, written by Better Auth since 2026-12-16 (below).
- **Workspaces partition an organization.** Employees carry both `organizationId` and
  `workspaceId`; routes are nested under `/workspaces/:workspaceId`.
- **Avatars are icon keys**, not uploads, because file storage (R2) is not wired yet.
- **No `tsx`.** The API runs on Node's native TypeScript support. Hence `erasableSyntaxOnly` and
  `.ts` import extensions in the root tsconfig.
- **Version pins.** TypeScript 6.0 (typescript-eslint does not support 7 yet). Prisma 7.10
  (npm "latest" was an 8.0 release candidate). ESLint 9 (eslint-config-next plugins).
- **Root tsconfig covers API, packages and workers**; the dashboard has its own. Stub packages
  need only `package.json` and `src/index.ts`.
- **Zod schemas live in `@workforce/shared`** so the form and the API validate identically.
- **Loading skeletons use `skullet` (pinned 0.0.3)**, the owner's choice and the one exception to "shadcn only".
  Each page wraps its real content in `<Skullet data sample>` (imported as `Skeleton as Skullet` from
  `skullet/react`) with a typed module-level `SAMPLE`, so the skeleton has the page's shape. Content
  that fetches or mutates by id renders only for real data (`data === SAMPLE ? null : …`). Colours and
  the flex/gap pass-through for its wrapper divs are in `globals.css`. `LoadingState` remains a
  generic fallback for small cards. Views with state and early returns use `loading={!data}` and `data ?? SAMPLE` instead;
  their sheets and dialogs stay outside the Skullet.
- **OpenRouter is the default AI provider** (owner's choice), default model `openrouter/auto`, which
  lets OpenRouter choose per request; pin one with `AI_MODEL`. It is called with `fetch`, no SDK.
  Anthropic remains selectable with `AI_PROVIDER=anthropic` (default `claude-opus-5-5`); nothing
  outside `packages/ai-provider/src/anthropic.ts` imports its SDK.
- **The runtime writes to the database itself**, not through a storage interface, so every channel
  gets persistence by calling `runTurn`. The API route holds no conversation logic.
- **A failed turn saves nothing.** The user message and the reply are inserted together after the
  reply completes, so stored conversations contain only complete exchanges and a retry cannot
  duplicate a message. The chat page puts the unsent text back in the box.
- **Test chat talks to the latest version**, published or not, and only admins can send (it spends
  money and writes data); members can read conversations. Archived employees cannot be tested.
- **Knowledge is attached to the employee, not to a version.** Attaching or detaching a source
  takes effect on the next message, for every version. Versions stay immutable.
- **Embeddings are 1536 dimensions**, from `openai/text-embedding-3-small` through OpenRouter. The
  column is `vector(1536)`; a model with another size needs a migration and reprocessing every
  document. Searches only compare vectors made by the current `EMBEDDING_MODEL`.
- **Uploaded files are stored in Postgres** (`KnowledgeDocument.content`) so they can be
  reprocessed; object storage (R2) is not wired. Uploads are capped at 10 MB.
- **Uploads are a raw request body**, not multipart: one file per request, name in the query
  string. It avoids a multipart dependency.
- **Documents are processed by a background job** (`knowledge/document.uploaded`). With Inngest, a restart no longer
  strands a document; without it (in process) a restart mid-processing still leaves it PENDING until reprocessed.
- **No vector index.** Search is exact, filtered by tenant first. A hand-written HNSW index would
  be dropped by the next `prisma migrate dev`, because Prisma does not know about it.
- **Retrieved passages go in the system prompt**, and the question is sent as the user wrote it,
  so stored conversations and later turns contain the real question.
- **If retrieval fails, the turn fails.** An employee with knowledge attached does not fall back
  to answering without it.
- **Refusal fallbacks are not enabled** on the Anthropic call: the parameter is a beta that some
  models reject, and `AI_MODEL` is free-form. A refusal is reported as an error instead.

- **Customers belong to a workspace**, not to an employee: every employee in the workspace shares
  what is known about a customer. The same email in two workspaces is two customers.
- **Memory is key/value facts, not embedded message snippets.** The model proposes facts; a
  deterministic validator (`parseExtraction`) decides what is stored. One value per key, so
  "budget" is updated rather than accumulated. No vector search: a customer has tens of facts.
- **Extraction runs after the reply, in the background**, so memory adds no latency to the reply.
  The cost is a second model call per turn with a customer, on the same `AI_PROVIDER` and model.
- **A conversation's customer is fixed when it starts.** Test chat sends `customer` only for new
  conversations.
- **Secrets are rejected by code, not only by prompt**: keys like password/otp/cvv and Luhn-valid
  13 to 19 digit numbers never reach the database.

- **Tools are granted to the employee, not to a version**, like knowledge: a grant takes effect on
  the next message. The executor re-reads the grant on every call, so revoking stops the next call
  even mid-turn.
- **A grant covers the permissions the tool had when granted.** If a tool later declares a new
  permission, existing grants are denied until an admin grants it again.
- **Tool settings belong to the admin, arguments to the model.** The webhook URL and HTTP host list
  are grant config; the model cannot name another destination.
- **Retries are opt-in per tool and never after a timeout**, because the first try may have acted.
  Calendar and email do not retry; GET requests and webhooks (idempotency key = execution id) do.
- **Tool side effects survive a failed turn.** If the reply fails after a meeting was booked, the
  meeting and its audit row stay, the conversation is not saved. The conversation id is generated
  before the first tool call so audit rows and events can point at it.
- **Calls in one model response run one at a time, in order**, since they may depend on each other.
- **The calendar is built in; email goes through Resend** (owner's choice, 2026-11-19), test mode without a key.
  The booking tool converts local time with the employee's working-hours time zone.
- **The current date and time are in the system prompt** (employee's time zone), so "tomorrow at
  3 PM" can be resolved. This changes the prompt every minute; it already varied with knowledge.
- **Anthropic tools use `eager_input_streaming`** (the SDK skill's default for streamed client
  tools); the executor validates every input, which that requires.

- **Deepgram for STT, ElevenLabs for TTS** (owner's choice), Twilio for telephony. All three are
  called directly (fetch, `ws`), no SDKs. Twilio's audio, Deepgram's input and ElevenLabs' output are
  all 8 kHz mu-law, so audio is never converted.
- **TTS is one HTTP request per sentence**, started as soon as the sentence is complete, so the next
  sentence is synthesized while the current one plays. ElevenLabs' WebSocket input buffers text and
  its docs say it may not be faster when sentences are known.
- **Calls run inside the API process** on the WebSocket the API already serves, not in
  `workers/call-worker`; a separate worker would need its own public URL. Move them when calls need
  to survive API restarts or scale apart.
- **Media streams are authenticated with a signed `<Parameter>` token** checked on the `start`
  message, because Twilio does not sign the WebSocket handshake and stream URLs cannot carry a query
  string. Webhooks are checked with `X-Twilio-Signature` against `PUBLIC_URL` + path.
- **Barge-in triggers on interim words, not on voice activity**, so coughs and line noise do not cut
  the employee off.
- **The greeting is a template** (`{name}`) on the phone number or the outbound call, because the
  runtime only answers a caller's turn; the model speaks from the caller's first words on.
- **Callers are identified as customers by their phone number**, so memory carries across calls and
  across chat for the same identifier.
- **Telnyx is used through TeXML**, its Twilio-compatible markup, so webhooks, form fields and call
  statuses are Twilio's and only the media message format differs. Call Control (JSON events) would
  have needed a second call flow. Providers come from `.env` for now; a provider settings page is planned.
- **Telnyx webhooks carry a secret token in their URL** (`?token=`, an HMAC of the API key), because
  Telnyx does not document signing TeXML's voice URL request. Its Ed25519 headers are not checked yet.
- **Telnyx's outbound call API returns no call id** (per its API reference), so outbound status callback
  URLs carry `?callId=`, and the first callback stores the provider's id on the call.
- **API errors raised with `httpError` show their message even when 5xx** (502 from Twilio, 503 when
  not configured). Before, every 5xx said "Internal server error", hiding the provider-config 503.

- **Workflow runs are Postgres rows claimed with `FOR UPDATE SKIP LOCKED`**, not Redis/BullMQ or Inngest: no new
  infrastructure, runs survive restarts, waits are a `runAt` column, and several API processes can share the work.
  The runner lives in the API process (`buildApp`), like calls and document processing; move `startRunner` into
  `workers/agent-worker` when runs should scale apart. Tests get a runner only when they pass `workflows`, so test
  files running side by side never run each other's workflows.
- **The workflow definition is our own JSON**, not React Flow's node format. React Flow only draws it
  (`workflow-canvas.tsx`) and `onChange` hands back a new definition; positions are stored, the engine ignores them.
- **Workflows follow the employee versioning model**: saving appends a `WorkflowVersion`, publishing moves the live
  pointer, a run keeps the version it started with. Name and description are not versioned.
- **No loops, one way out per node** (yes and no for conditions). Runs stay finite and the engine is a simple walk.
- **Voice Call steps poll the Call row** instead of hooking into the call session: no change to voice code, and a
  lost status callback cannot strand a run (the step fails after 45 minutes).
- **Tool steps go through `ToolExecutor` with an employee's grant**, so workflows get the same permissions,
  validation and audit log as conversations; there are no workflow-level tool settings.
- **Retry is manual**: a failed step may have half-acted, so a person decides. Tools keep their own retry policy.
- **Idempotency keys are per step attempt** (`execution:node:attempt`): a crash re-run continues the same attempt and
  finds or deduplicates its effect; a manual retry is a person asking for the effect again, so it gets a new key.
  Where an effect cannot be found again (an AI Employee turn that may have used tools, a call row with no provider
  id), the step fails rather than risk doing it twice.
- **Deleting a workflow is a soft delete**: run history and audit rows stay, and restore is possible. It refuses
  while runs are in progress unless the caller says to stop them (the dashboard asks, naming the runs and the
  webhook). Restored workflows come back paused.
- **Inngest schedules workflow runs; Postgres still owns them** (2026-11-19). Run state, step rows, idempotency keys,
  `claim` and `advance` stay; Inngest replaces only the polling loop: an event per due run, `step.sleepUntil` for
  waits, a one-minute sweep for anything no event announced. Claiming in Postgres means a duplicate, late or retried
  event cannot run a step twice. Human Handoff does not use `waitForEvent`: Continue sends a new run event, which keeps
  one code path for both backends. A job runs at most 300 advance/sleep rounds; longer runs go back to the sweep.
- **Background jobs: Inngest, with an in-process fallback** (owner asked for Inngest; superseded 2026-12-08 by BullMQ, see the last entry). One set of handlers
  (`jobs.ts`); Inngest when its keys or `INNGEST_DEV` are set, else in process as before, so tests and keyless
  development need nothing running. Inngest brings retries, per-customer ordering across API processes (concurrency
  key, replacing the in-process queue), and sleeps that survive restarts.
- **Job events carry ids, never customer text**: Inngest stores event payloads, and conversations stay in our
  database. Memory jobs load the exchange by the reply id; channel jobs read the message's stored payload.
- **The example books the lead's requested time** (`preferredDate`, `preferredTime` in the trigger data). The call
  decides interest; picking a time during the call would need the employee to book it then (it can, with the
  calendar tool) or an extraction step.
- **React Flow 12.12.1, pinned exactly**: 13.0 was a day old when Phase 8 was built.

- **WhatsApp behind a provider interface: Meta, Twilio and Telnyx** (owner's choice, 2026-11-19), like telephony:
  any of them configured at once, each number on one, so a future provider settings page can switch them. Each
  provider turns its own webhook into the common model; the pipeline never sees provider formats. Called with `fetch`,
  no SDKs. One account per provider from `.env` for now. Meta channels route by Phone number ID, Twilio and Telnyx by
  the number itself; settings saved before providers existed count as Meta.
- **One customer key across channels, not an identity table.** Phones are stored as `+digits` everywhere (callers,
  WhatsApp's `wa_id` with "+" added, website identities normalized), emails in lower case. Phone and email of the same
  person stay two customers; merging needs an identity table and a merge rule (later).
- **Web chat visitors are matched to known customers only when the website signs the identity** (HMAC with the
  channel secret). An unsigned phone number from a browser could be anyone's, and would expose what the employee
  remembers about that person. Anonymous visitors get their own customer and memory.
- **Chat conversations continue for 24 hours of silence** (WhatsApp's own service window), then a new conversation
  starts, with the old one's summary recalled. Email continues by thread (In-Reply-To our message id) however long.
- **Webhooks answer 200 first and work after**, deduplicated by the provider's message id in the audit table (unique
  index), because Meta retries slow or failed webhooks. A customer's messages are answered one at a time, in order.
- **The inbound row settles after the reply is handed to the channel**, so RECEIVED means "still working" and a
  crash leaves visible RECEIVED rows rather than a false ANSWERED.
- **Sends are retried only on explicit rate-limit answers**, never on timeouts or network errors, since Meta and
  Twilio have no idempotency key and a retry after an unknown outcome could send a message twice. Telnyx takes an
  `Idempotency-Key`, so its sends also retry after network errors and 5xx.
- **Files the model cannot see are described to it** ("the customer sent an image with the caption ..."), voice notes are
  transcribed with the same Deepgram account, documents use the knowledge parser. Only metadata is stored.
- **Channel tool limits are enforced twice**: not offered to the model, and refused by the executor (`allowedTools` on
  the scope), so a model naming an unoffered tool cannot run it. The same check now makes "only tools offered this
  turn are run" true everywhere.
- **The widget is plain JavaScript served by the API** (`/widget.js`), in a shadow root, no build step, no
  framework, so any website can embed it and the host page's CSS cannot break it. Replies are plain text
  (`textContent`): no markdown rendering, so no HTML injection.
- **Email through Resend** (owner's choice): one provider sends for the email channel, the `send_email` tool and
  workflow Message steps, and receives mail on a verified domain. Called with `fetch`, no SDK. Without
  `RESEND_API_KEY` everything stays in test mode, as before. The JSON inbound hook stays for other inbound services.
- **Email threads by a tagged Reply-To** (`support+<conversation id>@domain`), because Resend assigns the Message-ID
  of what we send and does not tell us, so a customer's In-Reply-To cannot be matched to our reply. Resend receives
  every address on the domain, and the tag only continues a conversation that belongs to the same customer.
- **Test apps never use the `.env` email key**: a test that does not pass a provider gets test mode, so a developer's
  real Resend key cannot send mail from the test suite.
- **Voice turns go to the channel message log too**, so one log answers "what did customers say and what did they get
  back" on every channel; the timed call transcript stays as it was.

- **Handoff state lives on the conversation and is enforced in `runTurn`** (Phase 10), not in each channel, so no
  channel can forget it. While people have a conversation the customer's message is still saved (`held`), so the
  agent and, later, the AI see it.
- **Human agents are organization members, not only admins.** Answering customers is the agent's job; admins still own
  configuration. Change in `inbox.ts` if agents should be admins only.
- **Deterministic triggers run in code, judgement calls go to the model.** An explicit request for a person, a
  high-value customer and configured conditions are checked before the model is called (no cost, testable); low
  confidence and policy risk are reported by the model through a `transfer_to_human` tool that is not in the tool
  registry (it acts on the conversation, not the world). High-value and condition triggers fire once per conversation,
  so an agent handing it back to the AI is respected.
- **The handoff message is saved as the employee's reply**, so every channel delivers it the way it delivers any reply.
- **An agent's message is delivered before it is stored**, so the conversation never shows a message the customer did
  not get; a failed send is a 502 and the agent can retry.
- **Copilot suggestions are their own table**, never conversation messages; the agent's message records which suggestion
  it came from and whether it was edited.
- **The inbox is pushed, over the existing event stream** (`GET /workspaces/:id/events`, server-sent events through
  Redis), not WebSockets: data only flows to the dashboard, and replies are ordinary requests. Every saved message
  (`runTurn`'s `onSaved`, a finished call, an agent's reply) and every inbox action sends `conversation_updated` with
  only the id; the list and an open conversation fetch what changed. Polling stays as a backup: every 60 s while the
  stream is up, 5 s (list) and 4 s (conversation) while it is down, plus one catch-up after it reconnects. Test chat and
  the widget still poll (4 s / 2.5 s).
- **The inbox list is one ordered set of rows**, like a chat app's local copy: the first page (refetched on events) and
  the rows loaded by scrolling, once each, sorted the way the server sorts the view. A scrolled row named by an event is
  refetched with `?ids=`. There is no cap: only the rows on screen are drawn (`@tanstack/react-virtual`), and search
  (`?q=`: customer name, customer id such as email or phone, or title) finds older ones without scrolling. The substring
  match is served by pg_trgm GIN indexes on those three columns, built CONCURRENTLY (one per migration file).
- **Unread is per person** (`ConversationRead`: when each person last opened a conversation), like email: a customer
  message or a handoff after that, in a conversation not resolved, is unread. Opening a conversation (and reading new
  messages while it is open in a visible tab) marks it read.
- **"Online" exists only for web chat**: the widget's requests mark the visitor online for 30 s, announced on arrival and
  every 20 s while they stay; going offline sends nothing (the dashboard drops the dot when `until` passes). WhatsApp's
  API gives businesses no presence, and email has none, so those rows show recent activity instead.
- **Live call transfer replaces the call's markup with `<Dial>`** through the providers' update-call API, to one
  transfer number per employee (`escalation.transferNumber`: a person or a team line), not per agent: agents have no
  phone numbers in our data, and a team line lets the phone system ring whoever is free. If no one answers, the call
  ends and the conversation stays in the inbox queue for a callback. The result comes from `<Dial action>` (answered
  and talk time, no answer, busy, cancelled), and every attempt has a `CallTransfer` row created before the provider
  is asked. A failed transfer does not return the caller to the AI: the conversation is with people, and the AI must
  stay silent until someone hands it back.
- **Escalation settings added later are filled with defaults when read** (`configOf`), so old versions stay immutable
  and still load in the form.

- **Evaluation observes, never steers** (Phase 11). Grades live in their own tables, the runtime reads none of them, and
  jobs grade after the fact. Acting on them (alerts, routing, prompt changes) is a later decision.
- **Evaluators follow the versioning model, with one difference**: saving appends a version, but it becomes current at
  once (no separate publish), because a grader changes no customer-facing behaviour. Every result names the version that
  produced it, so changing a rubric never rewrites history.
- **Three grader kinds**: deterministic checks for what the data already knows (tool outcomes, handoff timestamps, reply
  latency), phrase rules for policy (cheap, explainable, testable), and LLM graders with a rubric for judgement
  (correctness, grounding, tone, resolution). Policy rules are phrase lists, not regular expressions: admins' patterns run
  on the server, and an escaped phrase list cannot be a slow regex.
- **Automatic evaluation waits for a quiet conversation** (10 minutes, swept every 5), not every turn: one grading per
  conversation state, and a duplicate state is refused by a unique key. The cost is LLM grader calls (four per
  conversation with the defaults), so LLM evaluators can be turned off one by one.
- **The evaluation worker is a package run as API jobs** (`workers/evaluation-worker`, through `jobs.ts` on Inngest or in
  process), like every other background job. A separate process would need its own deployment; move it when grading
  should scale apart from the API.
- **Links are resolved when the evaluation is created**: the employee version and model of the last reply, and the
  workflow version from data workflows already write (an AI Employee step's output, a Voice Call step's call idempotency
  key). No new column on conversations.
- **Regression replays go through `runTurn`** on a conversation with the `evaluation` channel, with the chosen version,
  so knowledge retrieval, prompts and handoff logic are the production ones. They get no tools (a replay must not book or
  send anything), no customer memory and no handoff notifications; the channel keeps them out of the inbox, analytics and
  the sweep.
- **Test apps never run the evaluation sweep**: tests share the database with development, and a global sweep would
  queue evaluations of the developer's own conversations. Tests call `queueDueEvaluations` with their organization.

- **Improvement never edits an employee by itself** (Phase 12). The analysis job writes suggestions only. A version is created
  when an admin asks to test a suggestion, it is not published, and it can be neither published nor rolled out until an admin
  approves it after the regression runs finished. Promote, roll back and publish are admin requests. This answers "never
  silently modify production" while keeping versions append-only: a suggestion's version is an ordinary version with a link.
- **The model may change only instructions, personality and goals.** Channels, tools, knowledge and escalation decide what the
  employee can do and who is told; a grader's verdict is not enough reason to change them. Proposals outside those fields are
  dropped by code (`parseProposal`), and the merged configuration must pass the same schema the form uses.
- **A pattern is an evaluator failing on the live version** (3+ failures, 20%+ of its results, 14 days), one suggestion per
  version and evaluator, ever: a rejected suggestion is not proposed again for that version, and a new version starts fresh.
- **The regression suite is a Phase 11 dataset linked to the employee**, not a new kind of thing: admins see and edit it on the
  dataset page, and testing a suggestion adds the conversations that failed (with "do not repeat" expectations) and a few
  recent passing ones (so a fix that breaks what worked shows as "broken"). Both versions are replayed on the same cases at
  the same time, so a model's day-to-day variation affects both.
- **Rollouts are per customer, by hash, not per message**: sha256(rollout id + customer key) mod 100 against the share, so a
  customer keeps one version across messages and channels, and raising the share never moves anyone back. No assignment
  table. One candidate per rollout and one rollout per employee (a unique column set only while active).
- **Publishing is blocked during a rollout**: the control is the published version, so moving it mid-test would mix the
  comparison. Promote or roll back first.
- **The KPI is read from evaluations** (Phase 11) by the employee version of each conversation's last reply: average score,
  share passing, or one dimension's pass rate. The control side also counts 14 days before the rollout, so a 5% rollout still
  has a baseline; the verdict waits for 10 conversations per side and a difference beyond a 95% Welch test. People promote or
  roll back; nothing acts on the verdict automatically.
- **Rollback publishes the version that was live before the current one**, from a release log that every publish, promote and
  rollback writes (`EmployeeRelease`). Rollbacks are skipped when looking back, so two rollbacks go back two versions instead
  of flipping between two.
- **The daily analysis runs on Inngest only**; without it, "Find improvements" runs it. A second in-process timer was not
  worth it for a once-a-day job.

- **The router is an `AIProvider`** (Phase 13): `ai.provider(route)` returns a provider bound to a tenant and a task, so every
  caller kept its code and only names its task. Who answered travels on the `done` event (`provider`, `model`, `costUsd`); the
  router's own name is never stored.
- **Policies are per organization, not per workspace or employee.** The organization holds the keys and the bill; a task-level
  policy (chat, voice, memory, ...) covers the task type and latency needs (voice can be pointed at a fast model).
- **No policy = the platform provider, and the platform is never added silently as a fallback.** An organization that brought
  its own key may not want its data sent elsewhere, nor the platform to pay; it lists the platform as a fallback if it wants one.
- **Fallback only before the first text, once per model, at most 3 models.** Text already streamed cannot be taken back
  (a second model would repeat or contradict it), and a bounded list of concrete providers (never a router) cannot loop.
  Refusals are not shopped around; a caller that cancelled is not retried. A tool step is a new call, so it is routed again.
- **A cost limit skips models with no known price.** An unknown price cannot be checked; the error lists every model ruled out
  and why. OpenRouter's reported cost is recorded after the fact but cannot be known before the call.
- **Keys are sealed with one server secret** (`AI_CREDENTIALS_KEY`), not a KMS: no new infrastructure. Rotating it meant
  re-entering keys; since Phase 14, `AI_CREDENTIALS_KEY_PREVIOUS` opens old rows while they are sealed again. Without it, keys cannot be stored and everything runs on the platform.
- **Usage rows are written per attempt and not awaited**, so a failed write never fails a reply; a row lost to a database hiccup
  is logged.
- **Latency and cooldown are remembered in the process**, not in the database: they steer ordering only, and a restart just
  measures again.

- **One connection table for every provider type** (Phase 14). Phase 13's `AiCredential` became `ProviderConnection` rows of type
  `llm` with the same ids (the migration copies them; the sealed key moves unchanged as format `v1`), so policies, usage rows and
  `/ai/credentials` keep working. New rows seal a JSON object of all secret fields (`v2`); a `v1` row is sealed again as `v2` the
  first time it is opened.
- **The catalog is data in `@workforce/shared`, the registry is code in `@workforce/providers`.** The dashboard renders forms and
  validates with the same catalog and `checkFields` the API uses; adapters and test calls stay on the server. "Supported" means a
  catalog entry with a registry entry (a test enforces it); everything else is `coming_soon` and cannot be connected.
- **Coming soon: Plivo, Vonage, SIP, and live recognition on Google and Azure** (owner's choice). Plivo and Vonage stream audio in
  their own formats (Vonage: 16 kHz linear PCM over its own protocol), SIP needs a media server, Google's live API is gRPC and
  Azure's is its SDK. Google and Azure transcribe recorded voice notes. VoiceStudio is supported through its OpenAI-compatible
  `/v1/audio/speech` (owner's request): it runs on the owner's machine, so it must be exposed at a public https address.
- **Audio from OpenAI-compatible speech servers is asked for as WAV and converted** (`wavToMulaw`: header parsed as it streams,
  mono, box-filtered resample to 8 kHz, G.711 mu-law). WAV says its own rate and depth, which "pcm" from unknown servers (Kokoro,
  VoiceStudio, custom) does not.
- **Resolution: workflow > employee > organization default > platform; later levels are fallbacks, the platform only when chosen**
  (an override naming it, or nothing configured at all), as Phase 13 decided for models. Overrides live on the employee and the
  workflow, not on versions, like tools and knowledge. A disabled or deleted connection named by an override is skipped (disabling
  is how an admin stops its use). For language models the task policy sits between the overrides and the default connection.
- **No fallback on authentication or configuration errors**, for every type including Phase 13's router: a wrong key or setting is
  the admin's to fix, and routing around it would hide it and send data to a provider nobody picked for that request.
- **What does not fall back**: telephony and WhatsApp (a number belongs to one account), storage (a file must be read where it was
  written), email after anything but a "try later" refusal (a network error or 5xx may have sent it).
- **Telephony and WhatsApp per organization through connection paths** (`/voice/<provider>/c/<id>/...`), not a lookup by number
  first: the signature can only be checked once the account is known, and a number only answers on its own connection.
  Stream tokens are signed with a platform secret (`AI_CREDENTIALS_KEY` when no platform phone account exists).
- **Calls check for live speech before ringing**: an inbound call is turned away politely, an outbound call refused (503), when the
  employee resolves to no provider with the `live` capability (Whisper alone can transcribe voice notes but not answer calls).
- **Test Connection uses the cheapest call that proves the key** and is limited to 10 per organization per minute; a second press
  while a test runs shares its answer. Limits live in the process (several API processes each keep their own).
- **DNS rebinding is closed by pinning, not by a second check**: `safeFetch` passes an undici `Agent` whose `lookup` refuses private
  answers, so the address checked is the address connected to. SMTP connects to the checked IP and verifies TLS against the name.
- **Uploads go to the organization's default storage when it has one**, else Postgres as before. A document remembers the
  connection it was written to, so changing the default never loses files, and a connection holding files cannot be deleted.
- **Speech, email and call usage share `AiUsage`** (with `providerType`, `operation`, `characters`, `seconds`) rather than new
  tables: one place for metrics, one pattern for "one row per attempt". Costs for them are estimated only when the admin enters
  `costPerUnit` on the connection: vendor prices change and no built-in table would stay right.
- **Memory confidence is the extractor's own rating**, stored when it gives one between 0 and 1 and ignored otherwise; a person's
  edit sets it to 1. Nothing acts on it yet (recall sends every fact); it is shown so admins can spot shaky facts.
- **Clearing a customer's memory also blanks conversation summaries**, because summaries are recalled into prompts just like facts.
  Conversations and messages stay: they are the business's record, not memory. Audit rows name keys and counts, never values, so a
  delete does not leave the deleted value behind in the log.
- **OmniDimension is a delegated telephony provider, not a media stream.** It runs its own speech, model and voice and offers no
  raw call audio, so our employee cannot talk on its calls. The owner wanted it as a calling provider anyway: employees (and
  workflow Voice Call steps) dispatch calls to an OmniDimension agent, and the transcript and summary come back into the
  conversation and customer memory. The employee's instructions, knowledge and tools do not apply during those calls; the
  agent's own prompt in OmniDimension does.

- **Conversation intelligence is deterministic and computed on read** (Phase 15). Phrase lists and regular expressions in
  English, Hindi and Hinglish: free, instant, testable, and each label can point at the phrase that produced it. Nothing is
  stored, so there is no backfill and no migration; the overview reads the newest 2,000 conversations of a period. Store
  insights per conversation (or add a model) when workspaces outgrow that or the misses matter.
- **Locale is operational context, not a classification of the customer.** Indian conventions (₹, lakh, day-first dates, +91 for
  bare 10-digit numbers) apply when the business's employee runs in an Indian time zone or an Indian language variant. A
  customer's +91 number, Hindi or name never changes how they are treated; the prompt tells the model not to infer background
  from them. Analytics count languages of messages, not nationalities.
- **Follow the customer's language and script per message.** Hinglish answered in Roman letters, Hindi in Devanagari: the
  latest message decides, so a customer who switches is followed. The employee's language stays the default.
- **Hinglish is an employee language (`hi-en`), mapped per speech provider**, so STT/TTS stay provider-agnostic: providers that
  can listen for several languages do (Deepgram `multi`), the rest are told Hindi or left to detect.
- **Aadhaar and PAN are recognised only to be masked or refused**: entities show `XXXX XXXX 1234`, memory rejects values and keys
  that hold them. `pin_code` stays a secret key (it may be a card PIN); postal codes are stored as `postal_code`.
- **Hindi call lines avoid gendered first-person verbs** (passive forms), since the employee's gender is not known.

- **The usage ledger is derived from rows that already record each fact** (Phase 16), not written at each call site. AiUsage,
  messages, calls, tool executions and workflow runs are immutable records the code already writes in one place each; the meter
  copies them with set-based SQL. Ledger ids are `<sourceType>:<sourceId>` with ON CONFLICT DO NOTHING, so any number of meter
  runs, retries or API processes count each fact once, and every billed line names its source. New code paths that write those
  rows are billed without touching billing.
- **Charges come from the ledger, never from counters**: a period's usage charge is the sum of the ledger's `amountUsd` over the
  period, written once as a `UsageCharge` before Stripe is called, and sent with an idempotency key.
- **Markup applies to platform cost only** (owner's choice; the rate is set only in the server's environment, never in the repository). Organizations' own keys are paid to the vendor directly,
  so their usage is recorded with amount 0. A cost nobody knows is recorded as unpriced and not billed, never guessed.
- **Calls are billed per started minute from the Call row**, once the duration settled (10 minutes after the call ended), because
  the provider's billed length can replace our estimate right after hang-up and ledger rows are never updated.
- **Stripe is isolated in one file and holds money, not truth.** Plans, limits, usage and invoices' copies live in our tables; Stripe
  objects are re-read on every subscription event (order-proof), and the only Stripe features used are Checkout, subscriptions,
  invoice items and the portal, so another gateway is a rewrite of `billing/stripe.ts` and the webhook route.
- **Usage is one invoice line per period, added to the renewal draft** rather than Stripe meters or Metronome (Stripe's recommendation
  for new usage billing): our ledger already has the numbers, and the owner wants to be able to change payment gateway, which
  Metronome would make harder. Revisit for prepaid credits or enterprise contracts.
- **Stripe review (stripe-best-practices skill, 2026-11-24)**: API version pinned (`2026-11-18.endive`); Checkout sends
  `integration_identifier` and never `payment_method_types`; organizations are resolved through the stored Stripe customer first,
  metadata and `client_reference_id` only as fallbacks; refunds, disputes and early fraud warnings are logged with the organization
  (nothing automatic acts on them); restricted keys (`rk_`) and sandboxes recommended in `.env.example`. Still fetch, not Stripe's
  SDK (the codebase calls every vendor that way).
- **The markup and the platform's provider cost are never shown to tenants** (owner's company policy, 2026-11-24). Billing, Reports,
  Model routing > Usage and Settings > provider metrics show what is billed, and provider cost only for an organization's own keys
  (its own vendor bill). The markup lives in `BILLING_MARKUP` on the server; `billing.test.ts` asserts no response carries it.
- **Limits are enforced only when billing is on** (Stripe configured), so development, tests and self-hosted servers are not limited.
  A limit check that fails (database hiccup) allows the action: the usage is still recorded and billed.
- **Limits stop new work, not work in progress**: a refused turn saves nothing and says why; a call over the minutes limit finishes;
  memory, Copilot and graders are not refused (they are billed).

- **The public API has its own contract, written by hand** (Phase 17). `public-api.ts` holds zod schemas of every object customers see,
  the route table and the webhook payloads; the API maps rows into them in one file (`public/serialize.ts`) and parses every answer
  with its schema, so an internal field can never leak and an internal rename cannot change a response. The OpenAPI document and the
  SDK's types come from the same objects, and TypeScript requires a handler for every route in the table. Internal routes keep their
  own types and may change freely. Versioned as `/v1`: within it, only additions.
- **API keys belong to one workspace and carry scopes**, like the dashboard's tenant model: the key's row decides the organization and
  workspace, never the request. A key is `wfk_<prefix>_<secret>`; only a SHA-256 hash is stored. The secret has 256 random bits, so a
  fast unsalted hash is safe (a slow hash protects guessable passwords, not random keys) and keeps verification cheap. Last use is
  written at most once a minute per key. Revoked keys stay as records.
- **Rotation creates a new key and gives the old one a grace period** (0, 1, 24 or 168 hours), so a deployment can switch without
  downtime; 0 revokes it at once.
- **Webhook events are derived from rows, like the usage ledger**, not emitted at each call site: messages, conversations, workflow
  runs, handoffs and calls are already written in one place each, and a scan every 5 seconds turns new ones into deliveries with
  deterministic ids, unique per endpoint. No code path can forget to emit, a crash between a write and an emit cannot lose an event,
  and any number of API processes can scan. Cost: up to ~5 seconds of latency (a minute on Inngest).
- **A scan cursor per endpoint, not a fixed window** (Phase 17, second pass): each scan reads from `scannedAt` minus 10 minutes (rows
  whose transaction committed after their timestamp), never more than 7 days back, and moves the cursor only after a scan that was not
  cut off by its 500-row page. An API that was down catches up; the NOT EXISTS check keeps the overlap from sending anything twice.
- **Webhook delivery: a 5-second timer in each API process without Inngest, Inngest's `webhook-sweep` schedule (every minute) with it.**
  Deliveries are rows claimed with `SKIP LOCKED` either way, so the schedule only replaces the timer (as for workflows): serverless
  deployments get delivery without a long-lived process, and the database is queried once a minute instead of every 5 seconds.
- **Standard Webhooks signing** (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<HMAC-SHA256>`): a published scheme that
  receivers' libraries already verify (Svix's included), with replay protection from the timestamp. The signing secret is sealed under
  `AI_CREDENTIALS_KEY` (it must be read to sign), shown once, and the endpoint must be public https (checked on save and on every send).
- **Retries: 8 attempts over about 3 days** (1 min, 5 min, 30 min, 2 h, 5 h, 10 h, 24 h), any non-2xx or no answer in 10 s; redirects
  are not followed. `webhook-id` stays the same on every attempt and on redelivery, so receivers deduplicate on it.
- **Idempotency-Key on the two public writes** (send a message, start a run): the first answer is stored and replayed for 24 hours per
  workspace; a failed request stores nothing, so it can be retried. The SDK adds a key itself when it retries a write.
- **Two message routes: whole and streamed.** `/messages` answers with the whole reply (and takes an Idempotency-Key); `/messages/stream`
  sends server-sent events through the same turn, refusing everything it can before the stream opens. Streams are not retried by the SDK:
  a turn that started may have used tools.
- **API writes go through the dashboard routes' own functions** (`employeeRoutes` and `knowledgeRoutes` return `create`, `saveVersion`,
  `publish`, `uploadDocument`; `resolveConversation` in inbox.ts), acting as `api:<key id>`, so plan limits, versioning, rollout checks,
  release logs and storage behave the same. The public employee shape is smaller than the internal config (name, role, description,
  personality, instructions, goals, language, timeZone); everything else starts from the dashboard's defaults and is kept on new versions.
- **Per-key rate limits count in each API process** (a fixed one-minute window), like Test Connection's limit: no new infrastructure,
  exact on one process, up to N times the limit on N processes. IP allowlists check `req.ip`, so deployments behind a proxy set
  `TRUST_PROXY`.
- **Webhook secret rotation signs with both secrets during a grace period** (Standard Webhooks allows several space-separated
  signatures), so receivers switch without losing a request; the SDKs accept any matching signature.
- **The SDK's types are generated, not imported**: `packages/sdk/generate.ts` turns the contract's zod schemas into plain TypeScript
  (`src/types.ts`, checked in, a test fails when stale), so the published package has no dependency on the monorepo or zod. Built with
  `tsc` (`rewriteRelativeImportExtensions`), no bundler. Python uses the standard library only; both SDKs mirror one route table.
- **Publishing the SDKs is the owner's step**: the package names must be in npm and PyPI accounts the owner controls, so `private: true`
  stays until a name is chosen.

- **Conversation insights are stored, not computed on every read** (`ConversationInsight`, one row per conversation). The insights
  read recomputes rows that are missing or older than the conversation's `updatedAt` (newest first, at most 500 per request; the rest
  catch up on the next reads), then counts stored rows in SQL, so there is no 2,000-conversation cap. Lazy on read keeps one code path
  and needs no job: `updatedAt` already moves with every message, status change and handoff. Not-yet-refreshed rows still count with
  their older values, dated by `activityAt`.
- **Insights are computed by a job when a conversation goes quiet** (2026-11-26), swept like grading (`insights-sweep`, 10 minutes
  idle, every 5 minutes; `insights/analyze` per conversation, ids only). The lazy read path stays as the safety net for a delayed
  job or a still-active conversation, so the output is unchanged; normally it finds nothing to do.
- **Messages carry their conversation's tenant** (`ConversationMessage.organizationId`/`workspaceId`, copied on every insert,
  backfilled by migration `20261126130000_message_tenant`, index `(organizationId, workspaceId, createdAt, conversationId)`), so
  "active conversations" (handoff rate and its previous period, in handoff analytics and the dashboard; `activeConversations` in
  inbox.ts) are counted from the workspace's messages of the period instead of a relation filter that probes every conversation of
  the workspace. Distinct conversation ids come from the index alone, then each conversation is joined once for the channel. A
  message-driven query on the existing `createdAt` index was not enough: the planner still walked the workspace's conversations, or
  read every tenant's messages of the period. EXPLAIN ANALYZE, 6M synthetic messages, 600k conversations, 40 workspaces: 240k-
  conversation workspace, 30 days 1.7-3.7 s before (1.9-2.3 s / 0.75-1.6 s with `createdAt` only), 0.27 s after; previous 30 days
  1.5 s to 0.27 s; 15k-conversation workspace 0.22-0.28 s to 0.02 s. Conversations never move workspace, so the copy cannot drift.
- **Handoff analytics and the quality overview aggregate in SQL** instead of loading 10,000 rows: `percentile_disc` equals the
  nearest-rank `stats()`, averages and one-decimal means are rounded in JS from SQL sums and counts, and ties keep the most recent
  group first (`max(...) DESC`), as the in-memory version did.

## Marketplace packages are data, reviewed by people, and installed as copies (Phase 18)

A marketplace version is a JSON manifest checked by a strict zod schema: texts, lists, a settings form and a template of the
employee's versioned fields. Unknown fields are refused rather than dropped, so a package cannot smuggle in scripts or URLs to load,
and tools can only be the built-in registry's. Nothing runs: settings reach the template by plain `{{key}}` substitution. Running
publisher code would need a real sandbox (isolated process, no network, no tenant data); it was not built, so packages cannot carry code.

The danger left is what the texts tell the model. The automated scan refuses the obvious (instructions to ignore other instructions,
invisible and bidi characters, secret-looking keys, placeholders that are not settings) and flags the rest for the reviewer; approval by
a marketplace reviewer is required before anything is listed. Reviewers are platform admins with "Marketplace reviewer" switched on
(Platform > Admins), not an organization role (Clerk roles are per organization). Until 2026-12-01 they were Clerk user ids in
`MARKETPLACE_REVIEWER_IDS`; that needed a restart for every change, left no record, and gave review power to an ordinary Clerk account.
Review now runs on the platform sign-in (password + mandatory TOTP), changes apply at once, and every grant, revoke and decision is in
`PlatformAuditLog` (decisions against the publishing organization, so they show on its platform page). Network tools are only ever configured by the installer: the publisher names `http_request`, the installer chooses the hosts.
Required integrations (llm, email, telephony...) are information only and grant nothing; tools are actions the model takes
by itself, so each needs the installer's approval. An email integration (replying on the email channel) never implies the `send_email` tool.

Installing creates an ordinary employee in the installer's organization, so every existing tenant check applies and the publisher has no path
to it. Upgrades never happen by themselves: the installer reviews the tools a new version adds, and the upgrade saves a draft version that
someone still has to publish. Upgrading replaces the package's texts (role, instructions, goals...) and keeps the employee's own name, hours
and escalation; edits made to those texts after installing are in the earlier version (compare and republish if needed).
The audit log is per organization and never shows a publisher who installed its listing.

## The landing page lives in the dashboard app; the status page is our own (Phase 20)

The landing page is a `(marketing)` route group in `apps/dashboard`, not a separate `apps/web`: one deploy, the same shadcn
components, theme and Clerk sign-up. The dashboard home moved to `/dashboard`. Clerk is provided only by the signed-in layouts and
the proxy skips Clerk on marketing paths for visitors without Clerk cookies: Clerk's script and its development-instance handshake
redirects cost the landing page more than anything else (Lighthouse performance 37 -> 66 locally).

The status page is ours (checks every minute, 90-day bars, incidents from `/platform`), not a hosted service. Known limits:
it runs inside the API, so when the API or the database is down no round is recorded (components drift to "unknown", never a false
green; `/status` itself may fail) and the footer badge reads "Status unavailable". A hosted watcher can be added later without
changing this design. Providers count as up below HTTP 500, because the narrow keys providers recommend (Resend "sending access",
scoped Deepgram or ElevenLabs keys) answer 401/403 on every read endpoint; a revoked key therefore does not show publicly (the
platform Health page covers provider failures). `/status` renders per request rather than with `"use cache"`: a build-time snapshot
of live status would be wrong, and the build would need the API; the API caches the page for 30 s.

Design: the owner asked for vercel.com, then cal.com's feel made our own: a cal.com-style header with dropdown panels, the
dashboard's Geist, monochrome (status colours only where they mean status), a voice waveform as the signature element. Following the
impeccable skill's craft floor: no eyebrows or section numbers above headings, no identical fade-in on every section, no invented
proof (logos, testimonials, numbers).

## Agent tools reach people through the recipient rule, and tasks and leads are memories (Phase 21)

- **The model never chooses a phone number.** SMS, WhatsApp and callbacks use `customerPhone`: the verified E.164 `externalId`, else
  the profile number, and only one profile number per conversation. Otherwise the model could be talked into texting anyone, and
  an employee could spend the platform's messaging money on strangers. The lock reads earlier SUCCEEDED executions' output `to`,
  so a tool that sends to a number must declare `to` in its output schema, or the lock cannot see it.
- **`run_workflow` refuses inside a workflow.** A conversation on the `workflow` channel, or a call a workflow placed, cannot start
  workflows: a workflow that calls a customer whose employee starts the same workflow would loop. `{{trigger.input.*}}` in a
  recipient field only warns in the editor: the AI chooses that input, so the warning says to use `{{trigger.customer.*}}`.
  Workflow Tool steps stay on `WORKFLOW_TOOL_NAMES`; the conversation tools make no sense without a conversation.
- **Tasks, notes and leads are memories, not new tables.** They reuse `validFact` (200-char cap, no Aadhaar/PAN), recall and the
  customer page's edit, delete and export. A new table would have needed its own tenant filters, audit and export for little gain.
  Task text is capped at 140 so the due date fits in 200.
- **`end_call` and callbacks stay conservative.** A caller who talks over the goodbye is not hung up on. A callback is placed once:
  a failed call is not retried (a second call to a customer who did not answer is worse than a missed one), and one more than 30 minutes late is dropped.
- Not tried for real: SMS, DLT templates, WhatsApp sends, callbacks on a real line. All run against fakes.

## Integrations: typed-in templates, CRM as a provider type, stream-first Exotel (2026-12-04)

- **WhatsApp templates are typed into the tool's settings, not fetched.** Like the SMS DLT templates. Listing them needs the
  WABA id (Meta has no documented way from a phone number id), Twilio's Content API and Telnyx's own list, three formats for a
  list an admin edits rarely. Positional {{n}} only; named-parameter templates are not supported yet.
- **CRM is a provider type, default connection only.** Credentials, Test Connection, audit and rotation come with the provider
  settings. No overrides or fallback: two CRMs would split a customer's history. Only identity fields map to CRM fields;
  everything else goes on a note or Task, because custom properties differ per account and an unknown one fails the whole write.
- **`capture_lead` never fails on the CRM**, as with its webhook: the lead is already in memory, and a failed tool makes the
  model apologise for something that worked. The workflow step does fail, because a run's author wants to see it and retry.
- **HubSpot by key, Salesforce by client credentials.** No OAuth redirect flow to build or app to get listed. HubSpot stopped new
  private apps in 2026; service keys are their replacement and work the same on the wire.
- **Exotel is admitted from the stream.** The Voicebot applet's dynamic-URL request is undocumented, so the flow points at a
  fixed stream URL with a token and the start event's `call_sid`/`from`/`to` stand in for the inbound webhook. Exotel signs
  nothing; the token comes from the connection's API token, so rotating the token changes the URL the admin pasted.
  Trap (first live call, 2026-12-07): the applet connects to the URL without its query and sends the query as the start
  event's `custom_parameters`, so a stream that admits itself has its token checked there, not in the URL.
- **Plivo gets two extra webhooks rather than a different session.** It fetches markup from URLs where Twilio takes it inline,
  so `/answer` and `/dial` serve what Twilio's API calls would have carried.
- **Stripe Tax is an env switch.** It needs settings only the platform owner can make in Stripe (head office, registrations).
  It cannot handle GST for a seller based in India.

## Calling and speech parity (2026-12-10)

- **A SIP number is verified by an inbound call, not by us calling out.** Outbound over a customer's trunk is the thing we cannot trust before it works, so the caller phones the number and the line reads a sealed 6-digit code (10-minute window, 5 a day, 3 wrong tries then 410). Until verified the number takes and places no calls.
- **Sarvam was dropped.** Self-hosted IndicConformer (`workers/indic-stt`) covers Indian-language recognition; Deepgram stays the default. IndicConformer has no English, so `en` answers 400 and `hi-en` decodes as Hindi.
- **Ambient sound is generated, not recorded.** Room and office tones come from a seeded generator (same seed, same bytes, no assets); a customer may upload one WAV (max 2 MB, 60 s, 16-bit PCM, 8000-48000 Hz) instead.
- **The ambient mixer is paced.** `PacedMixer` emits a 20 ms frame per tick from `Date.now()` (catch-up at most 10 frames) instead of mixing when TTS arrives, so marks, barge-in and clear stay correct.
- **The monitor tracks the holding monitor by its session id.** Commands carry the `CallMonitorSession` row id, not just the user id: a second supervisor cannot talk or hand back, and a refused takeover does not set `tookOver`. If the supervisor vanishes (no `watch`) the session hands the call back.
- **Vonage marks and clear are emulated in the provider via `attach`.** Its socket has no marks or clear, so `vonage.ts` paces audio at real time, fires marks behind their audio and clear drops its queue; the session passes `send` and `emit` through an optional `attach`.
- **The Indic socket pins a public address with `publicLookup`**, like other outbound fetches, so a worker URL cannot be pointed at an internal host (SSRF).
- **The Indic worker refuses to start without a key**, so a worker on a public address cannot be left open.
- **Web calls are a provider that is not in `voice.telephony`.** Putting it there would make phone-number add try `web.configureNumber` and list it in provider settings; `providerService.telephony("web", null)` returns it.
- **The web call token admits one stream**: RINGING to IN_PROGRESS by a conditional update; a replay after the call ended opens nothing and bills nothing.

## Call capacity and the database pool (2026-12-11)

- **`pnpm load:voice` (apps/api/src/voice-load.ts) measures one API process**: the real routes, session and Postgres with fake STT, TTS and model at set delays, callers in a child process. It refuses a Neon `DATABASE_URL`.
- **The pg pool is 30 per process, not pg's default 10** (`DATABASE_POOL_MAX`). At 200 concurrent calls, 10 connections queued each turn: 1.2 s from the caller's turn to the model; 30 brought it to 0.2 s. CPU (72% of one core) and the event loop (p99 26 ms) were not the limit. Connections open on demand; processes x pool must stay under the database's connection limit.

## Traps already hit

- **Next's proxy matcher skips only listed static extensions.** `.txt` and `.xml` are not among them, so `/robots.txt` and
  `/sitemap.xml` went through Clerk; a route group's share image is served as `/opengraph-image-<hash>` and was redirected to
  sign-in. All are public in `lib/public-paths.ts`.
- **Filling lucide icons.** Shapes paint in document order: Mail's envelope rect comes after its flap, so a filled Mail is a white
  box (the flap is drawn again on top); lines such as the Bot's antenna turn into triangles when filled.
- **`fromTo` in a GSAP timeline renders immediately.** A looping timeline whose last step is `fromTo(slide0, …)` hid slide 0 when the
  timeline was built; use `.to` with start states set once, or `immediateRender: false`.
- **`pnpm db:migrate --name x`** appends the flag to `prisma generate`, so `migrate dev` waits for a name forever and holds the
  advisory lock; run `npx prisma migrate dev --name x` in `packages/database`.
- **Inbound channel messages were deduplicated across all organizations.** `ChannelMessage` was unique on
  `(channel, direction, providerMessageId)`, so one email sent to two employees (or two businesses) shares a Message-ID and
  the second copy was dropped as a duplicate. It is unique per receiving channel now (`channelId, direction,
  providerMessageId`). Test lookups by provider id must filter on their own organization too.

- **`tsx watch` does not start under `pnpm --parallel` on Windows.** Fixed by using `node --watch`.
- **`pnpm add` inside a package crashes when the path has a lower-case drive letter** (`d:\`), which
  is what Git Bash and this VS Code workspace give. Use `--filter` from the root, or PowerShell at `D:\`.
- **Prisma 7 `migrate dev` does not regenerate the client.** The `migrate` script runs `generate` after.
- **Next.js 16 keeps visited pages mounted but hidden.** Form state survives navigation, so forms
  reset `saving` in `finally` and are re-keyed after a successful save.
- **Next.js reports "dropped segment" if a layout withholds `children`.** The shell always renders
  the page; `withWorkspace` shows the loading state inside the page instead.
- **shadcn's `SidebarMenuSkeleton` uses `Math.random()`** and causes a hydration mismatch. Use `Skeleton`.
- **shadcn's generated `use-mobile.ts` failed lint**; rewritten with `useSyncExternalStore`.
- **`@fastify/cors` allows only GET, HEAD, POST by default.** Methods are listed explicitly.
- **Prisma `upsert` is not atomic**: it reads, then inserts, so simultaneous calls fail with P2002.
  First-request provisioning in `GET /workspaces` returned 500s on real Postgres because of it.
  Use `createMany({ skipDuplicates: true })` (`ON CONFLICT DO NOTHING`) for create-if-missing.
- **A `prisma dev` throwaway database cannot take the two API test files in parallel.** Test
  against the Docker Postgres instead.
- **The Anthropic SDK reports a missing API key as a plain `AnthropicError`**, not an `APIError`, and
  only when the first request is made. `anthropic.ts` maps that to the `auth` kind.
- **Prisma `migrate dev --create-only` then edit** is how the pgvector migration got its
  `CREATE EXTENSION IF NOT EXISTS vector` line; Prisma does not write it.
- **Do not type `\uFEFF` in a regex through an editor that expands escapes**: it became a literal
  invisible character and failed lint. `parse.ts` compares the char code instead.
- **Node's `BlockList` checks IPv4 addresses against IPv6 rules too** (as `::ffff:a.b.c.d`), so a
  `::ffff:0:0/96` rule blocks every IPv4 address. It also maps the other way by itself; no rule needed.
- **Bidirectional Twilio streams never echo our audio**: only the caller's track arrives, so there is
  no echo to cancel, and `mark` echoes are the only signal that audio was heard.
- **Test fakes that serve both the reply and memory extraction get their scripts consumed by the
  background extraction call.** Fake providers answer requests whose system prompt starts with
  `EXTRACTION_PROMPT` separately.
- **The secret-file hook blocks any command that names `.env`**, including
  `node --env-file=../../.env`. Run tests with `pnpm test` (`LIVE_AI=1 pnpm test` for live ones).
- **React Flow controlled nodes stay hidden until measured.** The canvas keeps the `dimensions` changes from
  `onNodesChange` and passes them back as `measured`; dropping them leaves nodes invisible.
- **Next.js keeps the list page mounted while a detail page shows**, so a headless-browser check waiting for
  `tbody tr` can match the hidden list. Wait for something only the visible page has.
- **A dev dependency named `cn`** is legitimate: shadcn publishes it and its registry requires it.

- **A webhook test that checks the inbound row raced the reply**: the row said ANSWERED before the outbound row
  existed. Fixed by settling the inbound row last (see Decisions).
- **`satisfies` an interface rejects an object's extra methods.** WhatsApp providers are typed as returning the
  `WhatsAppProvider` interface, which has every method they expose.
- **Long heredocs through the Bash tool can fail to parse** ("unexpected EOF while looking for matching `'`"). Write
  edit scripts with the file tool and run them.
- **The secret-file hook also blocks running one test file** with `node --env-file=../../.env --test <file>`; run
  the whole suite with `pnpm test`.

- **Heredocs through the Bash tool still fail** when the text has quotes or backticks (hit again in Phase 10). Write
  the script with the file tool, then run it.

- **`prisma migrate dev` refuses to run non-interactively when it would warn** (here: a new unique column). Write the SQL
  with `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` into a new migration folder,
  then `prisma migrate deploy` (Phase 12).
- **`schema.prisma` has CRLF line endings**; edit scripts that match multi-line text must normalise them first.
- **Importing `@workforce/providers` (or `@workforce/tools`) loads `@workforce/database`**, which throws without `DATABASE_URL`;
  tests that need no database set a dummy one before importing (Phase 14).
- **Prisma `groupBy` with a shared `by` variable does not typecheck**; the provider metrics use one SQL query with `FILTER` instead.
- **ESLint's `no-misleading-character-class` rejects a Devanagari class range starting at U+0900** (a combining sign); ranges in
  `entities.ts` start at U+0904. Python edit scripts must use raw strings for regexes: `"\b"` became a backspace once (Phase 15).
- **A Fastify `httpError` drops custom fields**; the error handler now passes `issues` through on 400s so catalog field checks map
  to form fields like Zod's do.

- **A running `pnpm dev` raced the webhook tests** (Phase 17): its 5-second timer claimed the test organizations' deliveries in the shared
  database and sent them to the test's unreachable address. The server's timer now skips organizations whose id starts with
  `org_test_` (testing.ts `newOrg`; Clerk ids never have a second underscore); tests deliver their own with `tick(organizationId)`.
- **Prisma's `$queryRaw` tag reads cooked template strings**: `\_` in a LIKE pattern became a bare `_` wildcard. Use
  `starts_with()` for prefixes.
- **Tailwind runs through `postcss.config.mjs` (`@tailwindcss/postcss`), not a custom Turbopack CSS loader.** The old
  `turbopack.rules` loader (`@tailwindcss/turbopack`) left stale CSS in `.next/cache`. Production builds, including Vercel's,
  which restores that cache, shipped the pre-redesign `globals.css`: wrong font variable, old colors and radius.
- **Fastify logs the request URL, and some URLs carry a credential** (Phase 19): `/platform/auth/enroll/<token>` and
  `/hooks/workflows/<id>/<token>`. Redact paths only cover fields, so a `req` serializer in `app.ts` masks those path segments.
- **Next.js rejects extra exports from `page.tsx`** ("not a valid Page export field"): shared constants go in a component file.
  Removing a page leaves `.next/types` pointing at it, and `tsc` fails until `next typegen` (the `typecheck` script runs it).
- **There is no Prettier config**: `prettier --write` reformats a whole file to 80 columns. Do not run it on a single file.
- **A field-name check for content must ignore numbers**: `/platform/usage` has `totals.messages`, a count. `platform.test.ts`
  only flags forbidden names whose value is text, an object or a list.
- **A test that creates employees must remove them in `finally`**: the Free plan allows one, so one failed assertion made the
  next two platform tests fail with 402.
- **API tests use fixed, globally unique ids** (providerCallId `CA1...`, numbers `+1555000xxxx`, Phase 21). A killed run leaves its
  `org_test_*` organization behind and the next run's voice and channel tests fail with 409 or 404: delete the leftover organization
  from the local database first. Two suites against the same database collide the same way, so never run two at once.
- **`PLATFORM_AUTH_KEY_PREVIOUS` opened old secrets but never re-sealed them**, so the old key could never be removed. Fixed in
  `acceptTotp`, as `AI_CREDENTIALS_KEY_PREVIOUS` already did for provider keys.

## Checking the signed-in UI without a login

Real sign-in needs a person. To exercise the UI automatically, temporarily return a fixed
session from `loadSession` in `lib/auth-client.ts`, run the API through
`buildApp({ authenticate })` with a fixed identity, and drive headless Edge over the DevTools
protocol. Remove all of it afterwards; none of it is in the repo.

## Unbounded lists page by keyset cursor; counts come from their own request

Every list that can grow without bound (customers, workflows, knowledge sources, archived employees, webhook
deliveries) pages by keyset (apps/api/src/cursor.ts): the cursor holds the last row's sort value and id and a
fingerprint of tenant, search and filters, and the next page asks for rows after that pair. OFFSET repeated and
skipped rows whenever the list changed between clicks (customers move whenever they talk), and grew slower with depth;
keyset reads only the page (customers: 0.2 ms at row 10,000 of 300k, against 9 ms with OFFSET). It does not freeze
the list: a row whose sort value changes moves to its new place. Cursors are not signed: every query also filters on
the caller's tenant, and a cursor used with another search or filter is a 400.

Pages never count. Tiles and "of N" come from a separate counts/summary request per search (customers/counts,
workflows/summary, knowledge/sources/summary), so changing page costs one indexed range read. The delivery log has no
count at all. The footer (useCursorPaged, rules in lib/cursor-pages.ts with tests) has first, previous, next and
last. Lists page from either end (`keysetQuery` in cursor.ts): each page returns nextCursor and prevCursor, ?before=
reads the reverse order and flips the rows, and ?last=1 opens the end at the same cost as the first page. When the
list has a total, Last asks for only the remainder (45 rows, 20 a page: the last 5), so pages from either end line up
and keep their numbers; a log without a count gets a full last page labelled "Last page". There is still no jump to
page N: that needs OFFSET, which this design left on purpose. Logs get filters instead (period, status, kind,
outcome), so the rows people look for are near the top. The lists that used to load a fixed newest 100 or 200 and page
in the browser (AI calls, the billing ledger, the channel log, improvements, marketplace and provider activity) page
on the server the same way; the summary endpoints no longer carry those rows. Each of those lists has an index ending in
(time, id) that matches its filters (the channel log per employee, AI calls per outcome), so a page in either
direction is an index-only range read with no sort; migrations 20261202100000-20261202101500 built them
concurrently and dropped the indexes they replace.

Transcripts (inbox conversation, test chat) load the newest 100 messages; older ones load by cursor when the reader
scrolls to the top (LoadOnView sentinel, scroll position kept), and polls ask only for messages after the newest one
shown (`?after=`), following `more` until caught up, so a burst of any size between polls is never skipped. Keyset
polling can in principle miss a message whose insert commits after a newer one was read; each message is one short
insert, so the window is milliseconds.

Bounded lists load whole and page in the browser with `usePaged`: current employees (50 per plan), an employee's
attached knowledge (20 at most). Migrations that build or drop indexes on big tables use `CREATE/DROP INDEX
CONCURRENTLY` alone in their file (it cannot run in a transaction).

## Customers sign in with Better Auth, not Clerk (2026-12-16)

Phase H sells the product under resellers' names, and Clerk charges for removing its branding, for each extra domain and past
100 active organizations. Better Auth (MIT, exact version pinned) runs inside the API on our Postgres. Someone must watch its
security advisories: we now own sign-in.

- **Cookie for the browser, short token for the API.** API traffic does not pass through the dashboard, so uploads, recordings
  and live streams work as before, and a reseller's own domain will too (a cookie shared by subdomains would not). The token
  lasts 5 minutes but is never enough alone: each request also reads the session and membership.
- **No auth package in the dashboard.** `lib/auth-client.ts` is a small store over the same routes, with the app's own error
  messages.
- **The library's organization delete is off.** It knows nothing of subscriptions, the typed name or the audit log.
- **A new session opens the organization joined first.** The active organization belongs to the session, so all tabs of one
  browser share it, as with Clerk.
- **Changing an email is confirmed from the old address first**, so a stolen session cannot take the account over.
- **`freshAge` is 0.** Otherwise the list of signed-in devices fails a day after signing in.
- **Signing up early with someone else's address gains nothing.** The confirmation link only opens a page; the address counts
  as confirmed with the account's password too (`POST /api/auth/confirm-email`), so neither a mail scanner nor the address's
  real owner can confirm a stranger's password. A password reset proves the mailbox: it confirms the address and removes other
  ways in. Google joins an existing account only when both sides have verified the email. The library's own link handler confirmed
  on a plain GET and kept the first password.
- **Links of an email change work only in a browser signed in to that account**, for the same reasons.
- **A token for another organization than the page shows is never used** (`tokenSource` in `lib/session.ts`): after switching in
  one tab, another tab went on writing to the previous organization under the new one's name.
- **An invitation is worth what its sender may still do**, or a removed admin could come back through one.
- **Passwords were not copied from Clerk**; people set one through "Forgot password".
- **Rate limits count `req.ip`.** Behind the dashboard's rewrite and a load balancer, `TRUST_PROXY` must be set, or all
  visitors share one limit. With `true`, someone who calls the API host directly may be able to invent addresses (it depends on
  the host's proxy), so tries are also counted per email address: 20 sign-ins and 5 emails in 15 minutes. The price: a stranger
  can make one person wait 15 minutes.

## Platform admins have a separate sign-in; they see metadata only (Phase 19)

Platform access must not depend on the customer-facing identity provider: a hole in the customer sign-in never grants it.
So platform admins are our own accounts: email, scrypt password and a mandatory TOTP code (RFC 6238, implemented with node:crypto,
no dependency), with 10 hashed single-use recovery codes and no SMS/email fallback (weaker). Nobody signs up: the first admin
comes from a CLI on the server, later ones are invited, and both use a one-time 24-hour enrollment link
(`/platform/enroll/<token>`, stored hashed). Authenticator secrets are sealed under their own `PLATFORM_AUTH_KEY`, not
`AI_CREDENTIALS_KEY`, so rotating or leaking one key never touches the other. Login is two steps (password, then a 5-minute challenge
with the code), so the code is only asked of someone who knew the password. A lost authenticator plus lost codes means another admin, or the CLI, resets 2FA (sessions end,
re-enrollment). Sessions are an opaque token in an HttpOnly Secure SameSite=Strict cookie (never readable by JavaScript), stored as
SHA-256, 30 minutes idle and 8 hours absolute; the browser only talks to the dashboard origin: `next.config.ts` rewrites `/api/platform/*` to the API, because `*.vercel.app` and `*.up.railway.app` are different sites and browsers drop cross-site cookies (sign-in, then logged out at once). Do not switch to `SameSite=None` instead: Safari blocks it anyway. Failures all answer the
same 401 so no route reveals whether an email exists; five failures lock the account for 15 minutes and twenty from one address
answer 429. Both are counted from audit rows in Postgres, so they hold across API processes. Writes need `X-Platform-Request: 1`
(a custom header forces a CORS preflight that only `DASHBOARD_ORIGIN` passes), on top of SameSite=Strict.

Admins see counts, metadata, plan, usage, limits, provider connection names and hints and members; never messages, customer
memory or profiles, document contents, transcripts or decrypted secrets (GDPR, India DPDP). Impersonation is not built. One role.

A suspended organization keeps read access (its data stays visible) while every write and every AI answer is refused; inbound
provider webhooks are still accepted and the message logged REJECTED, so providers do not retry forever. Suspension is one
column read uncached at each entry point (a primary-key read), so it applies on the next request on every process; `runTurn` checks it
first, which covers every channel at once. Custom limits live on `Organization` and go through the existing
limiter. Deleting has one path whoever starts it, a platform admin or the owner (`deleteOrganization`, the existing cascade); deletion is refused while a Stripe subscription is active, and audited in a table without a foreign key.
- **State the API instances must share goes through Redis when `REDIS_URL` is set** (`apps/api/src/shared.ts`): dashboard
  live events (pub/sub, a channel per workspace subscribed only while an instance has a dashboard on it), rate-limit
  counters (API keys, Test Connection: `INCR` on a key per fixed window, expiring with it), and widget presence and model
  cooldowns (kept in memory on every instance, changes broadcast over pub/sub so reads stay synchronous). Without it
  everything stays in process, so one instance needs no Redis; test apps never use it. Since 2026-12-08 the same Redis
  also holds the BullMQ job queue, so it must keep its data (persistence on, `noeviction`). If Redis is down, events are lost (the dashboard reloads
  counts when its stream reconnects) and requests are let through uncounted rather than refused. Channel rate limits
  already count Postgres rows, and message ordering across instances is the job queue's (BullMQ, below).
- **DLT `entityId` and `senderId` are stored but not sent** by the Twilio and Telnyx SMS adapters: the providers match a
  message to its DLT registration by the template text and the header registered in their own console, so only the template
  id is passed. Never tried on a real Indian line; if a carrier rejects texts, check this first.
- **Background jobs moved from Inngest to BullMQ** (2026-12-08, owner's choice: Inngest's free tier is far below the
  ~340k executions a month the one- and five-minute schedules make on their own, so it would mean a paid plan; BullMQ
  is free and needs only the Redis the API already uses). `jobs.ts` keeps one set of handlers and the in-process
  fallback; BullMQ runs when `REDIS_URL` is set. What Inngest did and what replaces it: retries -> `attempts` with
  exponential backoff; crons -> job schedulers in UTC, upserted by every process; `step.sleepUntil` -> the job moves
  back to the queue, delayed, and runs again from the top (every handler that sleeps is safe to re-run because runs and
  handoffs are claimed in Postgres); `step.run` is no longer memoized (the same handlers already skip done work);
  per-customer ordering (Inngest's concurrency key) -> free BullMQ has no groups (that is BullMQ Pro, paid), so
  ordered jobs take a sequence number per key in a Redis hash on `send`, a job whose turn has not come is delayed half
  a second, the turn passes on success or final failure, and a job that waited 15 minutes for a lost earlier one runs
  anyway rather than stalling the customer forever. Redis must therefore keep its data and never evict keys.
  No dashboard like Inngest's: failed jobs are logged, and the last 5,000 stay in Redis.

## Theme radius is 0.75rem, not 1.5rem (2026-12-08)

The 2026-12-07 theme set `--radius: 1.5rem`. Every `rounded-*` class is a multiple of it (`md` 0.8x, `lg` 1x, `xl`
1.4x, `2xl` 1.8x, `3xl` 2.2x), so cards became 24px round with as little as 16px padding, inputs almost pills, and
`rounded-2xl`/`3xl` panels 43-53px: corners cut into text. The owner chose to halve it everywhere (dashboard,
platform, landing) in one place, `globals.css`, rather than fix classes page by page. Do not raise it back to make
buttons softer: use `rounded-full` on the element instead.

## Google Calendar per workspace: the dashboard receives Google's redirect, not the API (2026-12-09)

Google sends the browser back to the dashboard's `/calendar` page, which posts the code and the signed state to the
API as the signed-in user. The API accepts it only from the admin who started it, so a consent link someone else sends
cannot attach the clicker's calendar to another workspace (OAuth login CSRF), and no public callback route or cookie
is needed across the two origins. One redirect URI per environment: `DASHBOARD_ORIGIN/calendar`.
Busy times are read with events.list, not freeBusy, so the copies of our own bookings (marked with the private
extended property `workforceEventId`) can be left out: freeBusy merges intervals and cannot tell them apart, which
would make a booking conflict with itself on reschedule. Revoking a refresh token ends the whole grant, every token of
it, so a token replaced by reconnecting is never revoked, and Disconnect revokes only when no other workspace still
uses the same Google account.
Google failing never fails a calendar tool: the booking stands on the built-in calendar, nothing is retried later,
and the error shows on the Calendar page's Google card until the next success.

## Human bridge: routing in code, per-person transcripts from our own channel split (2026-12-12)

The owner's attempt on OmniDimension depended on the model calling a transfer tool, which it often skipped, and the
human part of the call was not transcribed. So the routing decision is made before anyone speaks, by asking the
owner's routing webhook (2 s, then the number's fallback), and the bridge itself uses no AI. Each provider records the
bridge in two channels; we split the WAV ourselves and transcribe speech segments per channel with the existing file
STT (`STTProvider.transcribe` returns plain text, so a segment's start is its offset), instead of relying on a
provider's diarization. Consequences: transcripts need a WAV recording (Exotel records MP3: stored, not transcribed);
the recording notice always plays (consent), and providers that cannot whisper (Telnyx, Exotel's Calls/connect) play it
to the caller only. Provider details checked against their docs on 2026-12-12; still unconfirmed live: Plivo connecting
after `confirmSound` without `confirmKey`, Exotel's Programmable Connect query fields and where it posts the recording.
`call.completed` for a bridge call waits for `Call.processedAt` (or 15 minutes), so the owner's system gets the
transcript and summary in the same event. Processing retries live in the API process (like delegated recordings): a
restart loses them, and the event then goes out after 15 minutes without a transcript.

## Post-call: found by a sweep, decided in code, sent through destinations (2026-12-12)

Phase B. A call can end in many places (the session, a provider status callback, bridge processing, a failed dial), so
nothing hooks them: a sweep every minute claims ended calls once (`Call.postCallClaimedAt`, SKIP LOCKED) and queues
`call/ended`. Bridge calls wait for `processedAt` (or 15 minutes) and are analyzed only when their number keeps a
summary. The lead status and variables come from one model call after the call, never from a tool the model may skip,
and `parseAnalysis` keeps only values of the declared type (else null). The job is safe to run again: analysis once,
deliveries unique per (destination, call), call-ended workflows checked by `startedBy = call_ended` and `input.id`.
A claimed call whose job is lost is never analyzed (`shortcut:` in `post-call.ts`); its `call.completed` still goes out
after 15 minutes. `call.completed` now waits for `analyzedAt` for every call, so AI calls' events arrive up to a minute
later than before. The migration marks every older call as claimed, so deploying never analyzes the backlog.
Destinations are per employee and not versioned (they hold secrets, like numbers and channels); deliveries are their
own table (`CallDelivery`), not `WebhookDelivery`, because they are per destination, not per workspace event.
Google Sheets goes through an Apps Script web app the owner deploys (we POST a JSON row; Apps Script answers 302 after
running, which counts as delivered) instead of Google OAuth: the Calendar OAuth client would need a sensitive Sheets
scope, Google verification and every workspace reconnecting. Slack uses incoming webhooks for the same reason. Both
URLs are secrets: sealed, shown only as a hint. One `crm` type covers HubSpot and Salesforce by naming the connection
(`providers.crm(scope, record, connectionId)`).

## Call quality: settings in the version, tones made in the session, timeline written at the end (2026-12-12)

Phase C. Every new setting sits in the employee's versioned `calls` with a zod default, so `configOf`'s shallow merge
gives older versions today's behaviour (fillers off, ring 0, one "Are you still there?"). Screener handling is on by
default: it only acts on outbound calls whose first words match screener phrases, and never asks the model.
Fillers are synthesized once per process per TTS provider, voice, speed, language and phrase (`TTSProvider.voice`
names the voice), and only played when the reply has no audio after 700 ms; the clip goes into the same output queue
as the reply, so the reply follows it and a barge-in clears both. The ring is a tone we generate and send as
call audio, not a provider feature: the same on every provider, recorded like everything else. Key presses (DTMF in or
out, a `send_dtmf` tool) were built, removed at the owner's request (calls should feel like talking to a person, not an
old IVR menu), then brought back the same day as options, both off by default: the caller's keys reach the employee only
with the `keypad` call setting on, and the employee presses keys only when granted the "Press keys" tool. Language switching needs a recognizer that reports the language (Deepgram `multi`); the others stay in the
employee's language. None of our live recognizers takes a noise-reduction option, so noise reduction is ours: the call's noise floor is
measured (the quietest tenth of 20 ms frames) and, with the `noiseReduction` call setting on (off by default), frames
less than 8 dB above it go to speech recognition as silence; the recording keeps the original sound. A simple gate, not
spectral denoising: soft speech in a very loud room can be cut. The event timeline is kept in memory and written
in one `createMany` when the call ends; a crashed instance loses it (`shortcut:` in `session.ts`).
The handover on calls is one spoken line in the call's language ("one moment, let me pass you to my colleague"),
passed to `runTurn` as `handoffMessage`, instead of the chat handoff line plus "Please hold": the owner wants it to
sound like a person passing the phone. Hindi lines avoid gendered first-person verbs (the voice's gender is unknown).
Silence prompts written by the model get 1.5 s and fall back to the fixed lines, and are dropped if the caller speaks
meanwhile. Listening confidence and minimum speech are applied in the session for every recognizer that reports
confidence (Deepgram), and passed to ElevenLabs as its own VAD threshold and minimum speech. The TTS fallback wrapper
names its voice as `<connection>/<voice>`, because the filler cache is keyed on it: without that, two organizations
on the same provider would have shared clips.

## Call analysis: reuse the evaluation sweep, alerts by claim, audits as evaluation conversations (2026-12-12)

Phase D. The quality score on a call is the latest completed evaluation of its conversation: the evaluation sweep
already grades voice conversations, so no second grader was written. Analytics is raw SQL in one request (heatmap
grouped `AT TIME ZONE` the viewer's zone, checked with `Intl` before it reaches the query). Alerts are claimed with
`UPDATE ... FOR UPDATE SKIP LOCKED` so two API instances never send the same alert, need a minimum number of calls
before they judge a rate, and stay quiet for one window after firing. Slack and webhook targets are sealed like
destinations and shown by the same `hint`. Audits of outside recordings become a conversation on the "evaluation"
channel (kept out of the inbox, the meter and the sweep), so the existing evaluators and evaluation page grade and show
them. Speakers are split by the model from the transcript (one track, no diarization from every STT); the audio is
cleared once transcribed. Uploads are base64 in JSON, capped at 10 MB, rather than a new multipart path.

## Campaigns: a follow-up pass for the lead status, spend from billed minutes (2026-12-14)

Phase E. Call lists stay the campaign; no new model. The lead status comes from the post-call analysis about 20
seconds or more after a call ends, so settling does not wait for it: a reached row settles at once, and a follow-up
pass (every sweep, rows whose call was analyzed in the last hour) acts on wrong number, no conversation and callback.
Waiting in settle instead would have delayed every "Reached" and the list's completion. "Call me later" re-queues the
row (at least 18 hours, at most twice) rather than booking a calendar callback, because the analysis has no time to
book; when the employee booked one with `schedule_callback` in that call, the callback sweep owns it. A wrong number
or a provider "invalid number" error goes into `InvalidNumber`, which every list of the organization skips; there is
no dashboard to remove one yet. The daily cap per number counts every outbound call from it in the last 24 hours, not
only the list's, because carriers flag the number, not the list. List spend is billed minutes (rounded up per call, as
the meter bills) times `BILLING_PRICE_CALL_MINUTE` with the markup, found through the calls' idempotency keys
(`calllist:<entryId>:<try>`), because a row's `callId` only keeps its last try; AI and speech usage are not in it. A
budget without a configured call price is refused. Best-time retry ranks hours by the organization's outbound connect
rate over 30 days in the list's window zone and only looks 24 hours past the normal retry time, so a retry is never
pushed days out. Workflows add contacts through their own step type (`call_list`) rather than an option on Voice Call;
the workflow generator is not offered that step, because it cannot know list ids.

## Channels F1: virtual channel ids, org-wide opt-outs, SIP, billed broadcasts (2026-12-14)

- **Virtual channel ids.** Demo links and sandbox phones are not `EmployeeChannel` rows (that table allows one
  `web_chat` row per employee). They get ids `demo:<id>` and `sandbox:<id>` and a built `ChannelRow`, so the existing
  web chat code answers them unchanged. Their `ChannelMessage` rows carry the virtual id (`demo:<id>`,
  `sandbox:<id>`) as `channelId`, with no foreign key, so replies and insights still match a message to its channel.
- **Opt-out reach.** An opt-out applies to the whole organization, per channel (SMS or WhatsApp), not to one number or
  employee: a customer who said STOP to one line must not hear from a sibling line. Calls are untouched.
- **Broadcast billing.** Template sends from platform-account numbers are metered as `whatsapp_template` at the Meta
  per-country price plus `BILLING_MARKUP`; a flat `BILLING_PRICE_WHATSAPP_TEMPLATE` also gets the markup, like every
  other price. Sends on the organization's own connection are not billed. The price uses the category the provider
  lists for the template (stored on the message as `templateCategory` when sent), never the one the client typed;
  unknown is billed as marketing, the highest. The meter bills every send whose status is not FAILED or PENDING when
  it runs: a FAILED receipt that arrives before the meter runs is not billed, and one that arrives after does not
  reverse the charge.
- **SIP, not WebRTC, for WhatsApp calling.** Meta sends the call over SIP to the organization's Twilio or Telnyx
  endpoint, which reaches the voice session we already run; WebRTC would need a second media stack.
- **The WhatsApp calling number is verified against Meta's `display_phone_number`.** Inbound calls are routed by the
  number, so without the check any organization could enter another's number and take its calls or lock the owner out.
  Ambiguous numbers (two accounts) are refused.
- **Genesys is deferred.** There is no sandbox to test against; it stays a "coming soon" placeholder.
- **Trap: Telnyx profile webhook.** Saving an SMS number overwrites the messaging profile's webhook, which can redirect
  WhatsApp on the same profile; the card warns.

## Integrations F2: one calendar, Postgres cache, own search key (2026-12-15)

- **Instantly is a CRM provider.** It takes leads, which is what `capture_lead` and CRM Update produce; a separate
  type would duplicate the default-connection rules.
- **Generic busy filter by `externalEventId`.** Our own bookings are copied to the vendor calendar, so busy times that
  carry one of our event ids are dropped for every adapter, not only Google.
- **Postgres search cache.** 24 h per query and organization, no Redis; searches are slow and rare enough.
- **Web search uses only the organization's own Tavily key** (owner, 2026-12-15): the platform pays nothing.
- **Calendly move = cancel + rebook.** Calendly cannot reschedule through the API; a failed rebook says the old booking
  is already cancelled. `CalendarSync.move` then returns `"lost"` and the reschedule tool clears the stored
  `externalProvider`/`externalEventId`, so a later cancel never hits a dead id. A Calendly plan without the Scheduling
  API (403 on `/invitees`) is expected, not an alert: it is logged at info and leaves `lastError` alone (busy times only).
- **Sheet links are sealed in the tool config.** A share link grants read access to the whole sheet.
- **Zoho access tokens are cached per process, not per client.** The API builds a client per CRM push and Zoho allows
  10 access tokens per refresh token per 10 minutes, so the cache is a module-level map keyed by a hash of data centre,
  client id and refresh token, and concurrent calls share one in-flight request.
- **Sheet lookups match digits only for phone-like values** (digits, spaces, `+().-` on both sides). Ids and emails
  with 7+ digits ("ORD-1234567") match on exact text, so one customer's row is never returned for another's.
- **Zoho data-centre allowlist.** The token and API hosts are built from the data centre; only known ones are accepted
  so a user-typed value cannot send credentials elsewhere.
- **Trap: never run `prisma migrate dev` against the shared dev database.** In Task 3 it applied a drop and add for the
  column rename and lost data. Write the SQL by hand and use `migrate deploy`.

## Agent builder G1: warn-only simulations, run kinds, variables per conversation (2026-12-15)

- **Sidekick is a UI rename only** (owner, 2026-12-15). Code identifiers, routes and the `copilot` AI task keep their
  names; `sidekick-copy.test.ts` keeps "Copilot" out of visible text.
- **Simulations warn, never block** (owner). The Publish dialog shows the newest simulation run of that version; the
  button stays enabled whatever it says.
- **Simulations and replays are separate run kinds** (`EvalRun.kind`). Both live in the employee's regression suite,
  told apart by `EvalCase.source`; `caseIdsFor` picks the cases of the run's kind, so an improvement's replay never
  plays a simulation and a simulation run never replays a conversation.
- **Simulated tools never run.** A simulated executor checks the input against the tool's spec and answers a made-up
  success (`simulated: true`); bad input is `INVALID`, like the real executor, so no tool-failure handoff starts.
- **Templates are code** (`packages/shared/src/employee-templates.ts`), not database rows: shipped with the app, tested,
  no admin screen. Tools that need a connection are listed as "set up later" and not granted.
- **Tags are not versioned.** They organize the list; they do not change how an employee answers.
- **Variables are stored per conversation** (`Conversation.variables`), merged with each message's values (null
  removes one), so an API caller sends them once. Unknown tags are removed before the model sees the text. The
  marketplace's install-time `renderTemplate` is separate: it must keep unknown tags.
- **Avo cannot edit the greeting.** It lives on phone numbers and channels, not in the employee's config, so Avo's
  editable fields are description, personality, instructions and goals. Avo proposes; only the person's Apply changes
  the form, and saving is still theirs.
- **Memory pools not built** (owner): memory is already shared by every employee in a workspace.

## Phase G2: developer tools (2026-12-16)

- **Buying numbers waits.** The owner has not decided who pays the carrier (the customer's own account, or the platform).
- **MCP tools are generated from `/v1`** and call it in process, so scopes, limits and validation exist once. Trap: the hosted
  server must not check the key itself on `tools/call`, or each call counts twice against the key's rate limit.
- **`createDestination` takes no Idempotency-Key.** Its answer holds a signing secret, and replays store the answer in plain text.
- **A missing consent is a 403, not a 409.** The call-list sweep pauses the whole list on 400, 402 and 409; a 403 fails only
  that contact.
- **Listing call lists still needs `calls:write`.** Keys already issued rely on it; only the new read routes use `calls:read`.

## Platform owners and default providers (2026-12-17)

- **Owners are made on the server, never in the website.** Several people run the platform; someone who takes over one staff account, or
  finds a bug in a page, still cannot become an owner. For the same reason one owner cannot change another there.
- **Existing admins became staff.** Guessing an owner in a migration could pick the wrong person.
- **Every change on App settings takes a fresh authenticator code and emails all owners**, so a stolen browser session is not enough.
- **A saved key is reused only while the provider and its address stay the same.** Otherwise an owner's session could send the key to
  another server by editing the address and pressing Test.
- **A provider is tested before it is saved** (a language model must answer once): every customer without their own depends on it.
- **Trap: never edit a migration that any database has run**, even an uncommitted one: `migrate dev` then offers to reset that
  database. Ask which databases ran it first, and add a second migration instead.
- **Numbers and files never move when the default changes.** A number exists in one vendor's account only, so moving it would stop its calls.
- **A new embedding model waits for every document.** Vectors of two models cannot be compared: switching at once would make knowledge
  search find nothing until the documents are converted.
- **Exotel needs its list of numbers typed in.** Its API does not say who owns a number, so a customer could otherwise claim any number.
- **OmniDimension cannot be the platform's phone provider**: its calls run on one agent of one account.
- **Trap: `WHERE id IN (SELECT ... LIMIT n FOR UPDATE SKIP LOCKED)` can take more than n rows**, depending on the plan Postgres picks. Use
  `= ANY(ARRAY(SELECT ...))`. It let broadcasts pass their daily limit; fixed in `broadcast-sweep.ts`.

## Prepaid wallet with Razorpay (2026-12-17)

- **One wallet, two ways to buy** (owner): Pay as you go (no monthly fee, smaller limits) and the monthly plans. Both pay the same price for
  usage; plans differ in limits only. Pay as you go keeps the id `free` in the code and database, so no data had to change.
- **20% on top of every provider cost, on every plan** (owner asked for 15 to 20%). Razorpay keeps about 2% plus GST of each payment, so 15%
  would leave about 12%.
- **Razorpay only takes one-time payments.** Plan fees come out of the wallet, so no card mandates, and changing gateway touches one file.
- **The webhook is not believed.** It only names an order; Razorpay's API says whether the payment is captured. Webhook, browser and sweep
  share one function that adds the money once.
- **Plans have their own rupee prices**, not converted dollars, so the price shown is the price taken.
- **Wallet money is not refunded** (owner). An amount that arrives for a deleted organization is logged for a person to handle.
- **Nothing is switched on by the migration.** When the Razorpay keys are set, every organization starts at 0, and its AI employees stop until
  money is added. Tell customers before setting them on a live server.
- **Tax questions for the accountant:** SAC 998315, GST on advances (the receipt is a receipt voucher), and the monthly tax invoice: its
  wording, its date (the day it is made, in the next month), and money added before the registration but used after it (not invoiced now).
- **Automatic top-ups are at most ₹12,500.** Above ₹15,000 with GST the bank asks the customer to approve each payment.
- **An automatic payment with an unknown outcome is waited for, never repeated**, or the customer could pay twice.
- **One refusal stops automatic top-ups.** Asking again and again for a closed account helps nobody; an admin saves it again.
- **Fees for tools ($0.001) and workflow runs ($0.002) are our guesses**, as is $0.35 for a GB in the database. $0.005 is Twilio's published
  WhatsApp fee (December 2026); Telnyx's was not found, so it uses the same.

## Public API gaps and small gaps (2026-12-21)

- **Calendar booking through `/v1` runs the employee's own calendar tools** (`ai.tools.execute`, channel `api`), so grants,
  config, plan limits, the audit row and Google/Cal.com/Calendly copies behave exactly as in a conversation. The cost: a meeting
  with no customer cannot be moved or canceled through the API (the tools only find a customer's own bookings), so that is a 409.
- **`wallet.empty` needs its own column (`walletEmptyAt`)**: webhook events come from a scan over rows, and an event needs a time
  that stays put. A top-up clears it together with `lowBalanceSentAt`, so the next empty wallet fires again.
- **Scheduled runs get a fixed id (`sched_<workflow>_<due ms>`)** instead of a lock: two API processes sweeping the same minute
  both try, the unique id lets only one in (P2002 means "already started"). Runs missed by more than 15 minutes are skipped, not
  caught up, so a server down for a day does not fire a burst of stale runs.
- **WhatsApp files go by link, not upload**: every provider fetches media from a public https URL, so storing files would only add
  storage and expiry questions. Text up to 1024 characters (WhatsApp's caption limit) rides as the caption; longer text follows.
- **OCR runs locally with tesseract.js, not through an AI vision model**: the AI provider layer has no image input, local OCR costs
  no AI credit, and unpdf extracts page images as PNG (JBIG2 and CCITT scans too) so no native canvas is needed. Only pages with
  under 20 letters are read, English only, first 100 pages.
