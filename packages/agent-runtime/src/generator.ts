// Describe-the-employee: turns an admin's plain-language description into a draft employee. One model call,
// then every field is checked against what the workspace really has. Nothing is saved here.
import { AIProviderError, type AIProvider } from "@workforce/ai-provider";
import {
  CHANNEL_KINDS,
  defaultEmployeeConfig,
  defaultEscalation,
  employeeConfigSchema,
  GENERATE_STEPS,
  LANGUAGES,
  TOOL_NAMES,
  toolConfigJsonSchema,
  toolConfigSchemas,
  UPDATE_STEPS,
  type ChannelKind,
  type EmployeeConfig,
  type GenerateEffort,
  type GenerateEmployee,
  type GenerateEvent,
  type GeneratedEmployee,
  type GenerateStep,
  type ToolName,
} from "@workforce/shared";

/** What the workspace has: the only tools, knowledge sources and workflows a draft may name. */
export type GeneratorCatalog = {
  tools: { name: ToolName; title: string; description: string }[];
  sources: { id: string; name: string }[];
  workflows: { id: string; name: string }[];
};

/** The model's answer held no usable JSON. */
export class GeneratorError extends Error {}

// Room for the two questions every first draft may add (language, handoff) plus the model's own.
const MAX_QUESTIONS = 4;

/** Asked on a first draft unless the description already says it: both change how the employee behaves. */
const ASK_LANGUAGE = "Which language will your customers speak?";
const ASK_HANDOFF = "Should it hand the conversation to a person when it cannot help?";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);
const unique = <T>(items: T[]) => [...new Set(items)];

const prompt = (request: GenerateEmployee, catalog: GeneratorCatalog) => `You set up AI employees for businesses. From the owner's description, draft one employee.
Answer with one JSON object and nothing else:
{"name": "a first name, at most 80 characters",
 "description": "one sentence for the owner's team, at most 500 characters",
 "role": "the job title, at most 80 characters",
 "personality": "tone and manner, a few sentences",
 "systemInstructions": "the employee's full briefing: what the business is, what to do, what never to do, how to answer; written to the employee as 'you'",
 "goals": ["up to 5 short goals"],
 "language": "one of: ${Object.keys(LANGUAGES).join(", ")}",
 "workingHours": {"timezone": "${request.timezone}", "days": [7 entries Monday to Sunday: {"day": "mon", "enabled": true, "start": "09:00", "end": "17:00"}]},
 "escalation": {"enabled": false, "contactEmail": "", "handoffMessage": ""},
 "tools": [{"name": "a tool name from the list", "config": {settings matching that tool's schema}}],
 "knowledgeSourceIds": ["ids from the knowledge list that fit this employee"],
 "channels": ["any of: ${CHANNEL_KINDS.join(", ")}"],
 "stated": {"language": true if the description says which language customers speak, "escalation": true if it says whether or when to hand off to a person},
 "missing": ["up to ${MAX_QUESTIONS - 2} questions to the owner about what you could not tell from the description"]}
Rules:
- Grant only tools the job needs. Never make up URLs, host names, email addresses or phone numbers: leave them out and ask for them in "missing".
- Use only ids from the lists below.
- Write in the owner's language for "missing"; set "language" to the language customers will speak.
- Each question is one short sentence about one thing, at most 15 words, answerable in a few words; put your best guess in it
  when you have one ("30-minute demo slots?"). Never combine two questions in one.
- Never ask about the language or handing off to a person in "missing": report in "stated" whether the description says them.
- Ask only what you truly cannot decide and that matters; an empty "missing" list is normal. Never ask again, in any wording, a question the owner already answered or chose not to answer. Once the owner has answered questions, ask a new one only if something essential is still missing.
${EFFORT_RULES[request.effort ?? "standard"]}
${catalogText(catalog)}`;

/** Extra rules per effort level, at the end of the first-draft rules. */
const EFFORT_RULES: Record<GenerateEffort, string> = {
  lite: `- Effort: lite. Keep "systemInstructions" under 120 words and "goals" to 3 at most. Ask nothing: "missing" is []. Decide anything unclear yourself.
`,
  standard: "",
  thorough: `- Effort: thorough. Write a detailed "systemInstructions" (300 to 600 words) with parts for the business, the steps to follow, what never to do, and two short example replies. Ask every question that would clearly make the employee better.
`,
};

/** What the workspace has, for the model to choose from. */
const catalogText = (catalog: GeneratorCatalog) => `Tools (name, title, what it does, settings schema):
${catalog.tools.map((t) => `- ${t.name} | ${t.title} | ${t.description} | ${toolConfigJsonSchema(t.name)}`).join("\n")}

Knowledge sources (id: name):
${catalog.sources.map((s) => `- ${s.id}: ${s.name}`).join("\n") || "(none)"}

Workflows for run_workflow (id: name):
${catalog.workflows.map((w) => `- ${w.id}: ${w.name}`).join("\n") || "(none)"}`;

/** The draft's fields an update may change; anything else in the model's answer is ignored. */
const DRAFT_FIELDS = [
  "name",
  "description",
  "role",
  "personality",
  "systemInstructions",
  "goals",
  "language",
  "workingHours",
  "escalation",
  "tools",
  "knowledgeSourceIds",
  "channels",
] as const;

const updatePrompt = (catalog: GeneratorCatalog) => `You update a draft AI employee for a business from the owner's answers to your questions.
You get the current draft as JSON; the owner may have edited it by hand. Answer with one JSON object and nothing else, holding ONLY the fields
the answers change, with the same names and formats as the draft, plus "missing":
{"<a field the answers change>": <its new value>, "missing": []}
Rules:
- Leave out every field the answers do not affect. Never rewrite a field only to improve it.
- "tools", "knowledgeSourceIds" and "channels" are whole lists: give the complete new list if you change one.
- Never make up URLs, host names, email addresses or phone numbers; use only what the owner wrote.
- Use only ids from the lists below.
- "missing": a new question only if something essential is still unknown; usually []. One short sentence about one thing, at most 15 words. Never ask again, in any wording, a question the
  owner answered or chose not to answer. Write questions in the owner's language.

${catalogText(catalog)}`;

/** The owner's own words: a URL, host, email or number is kept only if it appears here (or in the form they edited). */
const providedText = (request: GenerateEmployee) =>
  [request.description, ...request.answers.map((a) => a.answer), request.base ? JSON.stringify(request.base.config) : ""].join("\n");

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const URL_RE = /https?:\/\/[^\s<>"'()]+/g;
const HOST = /\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}\b/gi;

/** The exact addresses the owner wrote: URLs as written (paths are case-sensitive), emails and hosts in lower case. */
function ownerAddresses(provided: string) {
  const emails = provided.match(EMAIL) ?? [];
  const urls = (provided.match(URL_RE) ?? []).map((u) => u.replace(/[.,;:!?]+$/, ""));
  const hosts = new Set<string>();
  for (const u of urls) {
    try {
      hosts.add(new URL(u).hostname.toLowerCase());
    } catch {
      // Not a URL after all.
    }
  }
  // Bare domains ("api.clinic.in"), outside URLs and emails so an email's domain is not taken as a host.
  for (const h of provided.replace(URL_RE, " ").replace(EMAIL, " ").match(HOST) ?? []) hosts.add(h.toLowerCase());
  return { urls: new Set(urls), emails: new Set(emails.map((e) => e.toLowerCase())), hosts };
}
type Addresses = ReturnType<typeof ownerAddresses>;

const ownerUrl = (v: unknown, a: Addresses) => typeof v === "string" && a.urls.has(v.trim());
const ownerEmail = (v: unknown, a: Addresses) => typeof v === "string" && a.emails.has(v.trim().toLowerCase());

const asObject = (t: string) => {
  try {
    const v: unknown = JSON.parse(t);
    return isRecord(v) ? v : undefined;
  } catch {
    return undefined;
  }
};

/** The draft object in the model's answer: a fenced block first, else the longest {"…"} span that parses. */
export function draftJson(text: string): Record<string, unknown> | undefined {
  for (const m of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) {
    const v = asObject(m[1] ?? "");
    if (v) return v;
  }
  const starts = [...text.matchAll(/\{\s*"/g)].map((m) => m.index);
  const ends = [...text.matchAll(/\}/g)].map((m) => m.index).reverse();
  // shortcut: at most 400 parse attempts, plenty for a real answer; a pathological one gets a 502.
  let attempts = 0;
  for (const start of starts)
    for (const end of ends) {
      if (end < start || ++attempts > 400) break;
      const v = asObject(text.slice(start, end + 1));
      if (v) return v;
    }
  return undefined;
}

/** A complete JSON string value of `key` in a partial answer, unescaped; undefined until its closing quote arrives. */
export function stringValue(text: string, key: string) {
  const m = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(text);
  if (!m) return undefined;
  try {
    return JSON.parse(`"${m[1]}"`) as string;
  } catch {
    return undefined;
  }
}

/** How an update names each field it changes. */
const FIELD_LABELS: Record<(typeof DRAFT_FIELDS)[number], string> = {
  name: "the name",
  description: "the description",
  role: "the role",
  personality: "the personality",
  systemInstructions: "the instructions",
  goals: "the goals",
  language: "the language",
  workingHours: "the working hours",
  escalation: "the handoff settings",
  tools: "the tools",
  knowledgeSourceIds: "the knowledge",
  channels: "the channels",
};

/**
 * Reports progress from the model's answer as it streams: a step becomes active when its first key appears (earlier
 * steps are then done, whatever order the model wrote them in), and the name and role, language, time zone and each
 * tool the workspace has are reported once, as soon as they are complete. Only what the answer really says is reported.
 * An update (`updating`) has its own short steps and reports each field it changes.
 */
export function draftProgress(catalog: GeneratorCatalog, emit: (event: GenerateEvent) => void, updating = false) {
  const order: readonly GenerateStep[] = updating ? UPDATE_STEPS : GENERATE_STEPS;
  let text = "";
  let at = -1;
  const said = new Set<string>();
  const tools = new Set<string>();
  const names = new Set<string>(catalog.tools.map((t) => t.name));
  const reach = (step: GenerateStep) => {
    const to = order.indexOf(step);
    if (to <= at) return;
    // The current step and any the model skipped over are done.
    for (let i = Math.max(at, 0); i < to; i++) emit({ type: "step", step: order[i]!, status: "done" });
    emit({ type: "step", step, status: "active" });
    at = to;
  };
  const once = (key: string, line: string | undefined) => {
    if (!line || said.has(key)) return;
    said.add(key);
    emit({ type: "thought", text: line });
  };
  const toolsOf = (from: number) => {
    for (const m of text.slice(from).matchAll(/"name"\s*:\s*"([a-z_]+)"/g)) {
      const tool = m[1]!;
      if (names.has(tool) && !tools.has(tool)) {
        tools.add(tool);
        emit({ type: "tool", name: tool as ToolName });
      }
    }
  };
  reach(updating ? "answers" : "read");
  if (updating)
    return {
      feed(chunk: string) {
        text += chunk;
        reach("changes");
        const toolsAt = text.search(/"tools"\s*:/);
        for (const field of DRAFT_FIELDS) {
          // A tool's "name" inside the tools list is not the employee's name.
          const at = text.search(new RegExp(`"${field}"\\s*:`));
          if (at >= 0 && !(field === "name" && toolsAt >= 0 && at > toolsAt)) once(field, `Changing ${FIELD_LABELS[field]}`);
        }
        if (toolsAt >= 0) toolsOf(toolsAt);
      },
      checking: () => reach("check"),
      finished: () => {
        if (at >= 0) emit({ type: "step", step: order[at]!, status: "done" });
      },
    };
  return {
    feed(chunk: string) {
      text += chunk;
      if (/"(name|role|description|personality)"\s*:/.test(text)) reach("identity");
      const name = stringValue(text, "name");
      const role = stringValue(text, "role");
      if (name && role) once("who", `${name}, ${role}`);
      const language = stringValue(text, "language");
      if (language && language in LANGUAGES) once("language", `Customers speak ${LANGUAGES[language as keyof typeof LANGUAGES]}`);
      const timezone = stringValue(text, "timezone");
      if (timezone) once("timezone", `Working hours in ${timezone}`);
      if (/"(systemInstructions|goals)"\s*:/.test(text)) reach("instructions");
      const toolsAt = text.search(/"tools"\s*:/);
      if (toolsAt >= 0) {
        reach("tools");
        toolsOf(toolsAt);
      }
      if (/"missing"\s*:/.test(text)) reach("questions");
    },
    /** The answer is complete: what is left is checking it against the workspace. */
    checking: () => reach("check"),
    finished: () => {
      if (at >= 0) emit({ type: "step", step: order[at]!, status: "done" });
    },
  };
}

/** Writes a draft employee from the description. Throws AIProviderError when the model fails, GeneratorError on an unusable answer. */
export async function generateEmployee(input: {
  provider: AIProvider;
  request: GenerateEmployee;
  catalog: GeneratorCatalog;
  timeoutMs: number;
  /** Progress as the answer streams (the streaming route); the validated draft is the return value either way. */
  onEvent?: (event: GenerateEvent) => void;
}): Promise<GeneratedEmployee> {
  const { provider, request, catalog } = input;
  const { base } = request;
  // The draft as the admin has it now, in the model's field names (the config's keys are the same).
  const current: Record<string, unknown> | undefined = base && { ...base.config, tools: base.tools, knowledgeSourceIds: base.knowledgeSourceIds, channels: base.channels };
  const progress = input.onEvent && draftProgress(catalog, input.onEvent, current !== undefined);
  const answered = request.answers.filter((a) => a.answer !== "");
  const skipped = request.answers.filter((a) => a.answer === "");
  const content = [
    request.description,
    current && `Current draft:\n${JSON.stringify(current)}`,
    answered.length > 0 && `Answers to your questions:\n${answered.map((a) => `Q: ${a.question}\nA: ${a.answer}`).join("\n")}`,
    skipped.length > 0 && `Questions the owner chose not to answer (decide yourself or leave the setting out):\n${skipped.map((a) => `- ${a.question}`).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  let text = "";
  for await (const event of provider.stream({
    system: current ? updatePrompt(catalog) : prompt(request, catalog),
    messages: [{ role: "user", content }],
    signal: AbortSignal.timeout(input.timeoutMs),
  })) {
    if (event.type === "text") {
      text += event.text;
      progress?.feed(event.text);
    }
  }
  if (!text.trim()) throw new AIProviderError("unavailable", "The provider returned an empty answer");
  const raw = draftJson(text);
  if (!raw) throw new GeneratorError("The model did not answer with a draft");
  progress?.checking();
  // An update: only the draft fields the model gave change; the rest is the admin's current draft. Checked as a whole.
  const changed = current ? DRAFT_FIELDS.filter((f) => f in raw) : undefined;
  const merged = current ? { ...current, ...Object.fromEntries((changed ?? []).map((f) => [f, raw[f]])), missing: raw.missing } : raw;
  const draft = validateDraft(merged, catalog, request.timezone, providedText(request));
  progress?.finished();
  // A question asked before, answered or skipped, is never asked again (ours included, e.g. a tool's settings).
  const asked = new Set(request.answers.map((a) => sameQuestion(a.question)));
  // A first draft asks for the language and handoff unless the description said them (unsure counts as not said).
  const stated = isRecord(raw.stated) ? raw.stated : {};
  const required = current ? [] : [stated.language !== true && ASK_LANGUAGE, stated.escalation !== true && ASK_HANDOFF].filter((q): q is string => !!q);
  // Lite asks nothing: the owner chose speed over questions.
  const missing = request.effort === "lite" ? [] : unique([...required, ...draft.missing]).filter((q) => !asked.has(sameQuestion(q))).slice(0, MAX_QUESTIONS);
  return { ...draft, missing, ...(changed && { changed }) };
}

/** Questions compared without case, punctuation or spacing. */
export const sameQuestion = (q: string) => q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Keeps only what is valid and what the workspace has; anything made up is dropped and asked about instead. */
export function validateDraft(raw: unknown, catalog: GeneratorCatalog, timezone: string, provided = ""): GeneratedEmployee {
  const o = isRecord(raw) ? raw : {};
  const questions: string[] = [];
  const addresses = ownerAddresses(provided);
  const base = defaultEmployeeConfig(timezone);
  if (!employeeConfigSchema.shape.workingHours.safeParse(base.workingHours).success) base.workingHours.timezone = "UTC";
  const shape = employeeConfigSchema.shape;

  // Field by field: a bad field falls back to its default instead of losing the whole draft.
  const config = { ...base } as Record<string, unknown>;
  for (const key of Object.keys(shape) as (keyof EmployeeConfig)[]) {
    if (key === "calls") continue; // the model does not write call settings: defaults
    let value = o[key];
    if (key === "workingHours" && isRecord(value)) value = { ...base.workingHours, ...value };
    if (key === "escalation") {
      const e = { ...defaultEscalation(), ...(isRecord(value) ? value : {}) };
      if (!ownerEmail(e.contactEmail, addresses)) e.contactEmail = "";
      // Numbers are compared on digits: the owner may write "+91 98765 43210" for "+919876543210".
      const digits = (v: string) => v.replace(/\D/g, "");
      if (typeof e.transferNumber !== "string" || !digits(e.transferNumber) || !digits(provided).includes(digits(e.transferNumber))) e.transferNumber = "";
      if (e.enabled && e.contactEmail === "") {
        e.enabled = false;
        questions.push("Which email address should be told when a conversation is handed to a person?");
      }
      value = e;
    }
    const parsed = shape[key].safeParse(value);
    if (parsed.success) config[key] = parsed.data;
  }
  if (!config.name) config.name = "New employee";
  if (!config.role) config.role = "Assistant";

  const known = new Set(catalog.tools.map((t) => t.name));
  const workflowIds = new Set(catalog.workflows.map((w) => w.id));
  const tools: GeneratedEmployee["tools"] = [];
  for (const t of Array.isArray(o.tools) ? o.tools : []) {
    if (!isRecord(t) || typeof t.name !== "string") continue;
    const name = t.name as ToolName;
    if (!(TOOL_NAMES as readonly string[]).includes(name) || !known.has(name) || tools.some((x) => x.name === name)) continue;
    const settings = { ...(isRecord(t.config) ? t.config : {}) };
    // Internal ids can never come from the owner's words; addresses only if the owner wrote them.
    delete settings.phoneNumberId;
    for (const field of ["url", "webhookUrl"]) if (!ownerUrl(settings[field], addresses)) delete settings[field];
    if ("allowedHosts" in settings) settings.allowedHosts = strings(settings.allowedHosts).filter((h) => addresses.hosts.has(h.trim().toLowerCase()));
    if ("workflowIds" in settings) settings.workflowIds = strings(settings.workflowIds).filter((id) => workflowIds.has(id));
    const parsed = toolConfigSchemas[name].safeParse(settings);
    if (parsed.success) tools.push({ name, config: parsed.data as Record<string, unknown> });
    else questions.push(`The "${catalog.tools.find((x) => x.name === name)?.title ?? name}" tool needs settings I could not guess. Add it on the Tools card after creating, or tell me what it should use.`);
  }

  const sourceIds = new Set(catalog.sources.map((s) => s.id));
  return {
    config: config as EmployeeConfig,
    tools,
    knowledgeSourceIds: unique(strings(o.knowledgeSourceIds).filter((id) => sourceIds.has(id))),
    channels: unique(strings(o.channels).filter((c): c is ChannelKind => (CHANNEL_KINDS as readonly string[]).includes(c))),
    missing: unique([...questions, ...strings(o.missing)].map((q) => q.trim()).filter((q) => q !== "" && q.length <= 300)).slice(0, MAX_QUESTIONS),
  };
}
