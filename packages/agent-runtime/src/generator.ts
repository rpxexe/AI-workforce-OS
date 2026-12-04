// Describe-the-employee: turns an admin's plain-language description into a draft employee. One model call,
// then every field is checked against what the workspace really has. Nothing is saved here.
import { AIProviderError, type AIProvider } from "@workforce/ai-provider";
import {
  CHANNEL_KINDS,
  defaultEmployeeConfig,
  defaultEscalation,
  employeeConfigSchema,
  LANGUAGES,
  TOOL_NAMES,
  toolConfigJsonSchema,
  toolConfigSchemas,
  type ChannelKind,
  type EmployeeConfig,
  type GenerateEmployee,
  type GeneratedEmployee,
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

const MAX_QUESTIONS = 3;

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
 "missing": ["up to ${MAX_QUESTIONS} short questions to the owner about what you could not tell from the description"]}
Rules:
- Grant only tools the job needs. Never make up URLs, host names, email addresses or phone numbers: leave them out and ask for them in "missing".
- Use only ids from the lists below.
- Write in the owner's language for "missing"; set "language" to the language customers will speak.

Tools (name, title, what it does, settings schema):
${catalog.tools.map((t) => `- ${t.name} | ${t.title} | ${t.description} | ${toolConfigJsonSchema(t.name)}`).join("\n")}

Knowledge sources (id: name):
${catalog.sources.map((s) => `- ${s.id}: ${s.name}`).join("\n") || "(none)"}

Workflows for run_workflow (id: name):
${catalog.workflows.map((w) => `- ${w.id}: ${w.name}`).join("\n") || "(none)"}`;

/** The owner's own words: a URL, host, email or number is kept only if it appears here. */
const providedText = (request: GenerateEmployee) => [request.description, ...request.answers.map((a) => a.answer)].join("\n");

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
function draftJson(text: string): Record<string, unknown> | undefined {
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

/** Writes a draft employee from the description. Throws AIProviderError when the model fails, GeneratorError on an unusable answer. */
export async function generateEmployee(input: {
  provider: AIProvider;
  request: GenerateEmployee;
  catalog: GeneratorCatalog;
  timeoutMs: number;
}): Promise<GeneratedEmployee> {
  const { provider, request, catalog } = input;
  const answers = request.answers.filter((a) => a.answer !== "");
  const content = answers.length
    ? `${request.description}\n\nAnswers to your questions:\n${answers.map((a) => `Q: ${a.question}\nA: ${a.answer}`).join("\n")}`
    : request.description;
  let text = "";
  for await (const event of provider.stream({
    system: prompt(request, catalog),
    messages: [{ role: "user", content }],
    signal: AbortSignal.timeout(input.timeoutMs),
  })) {
    if (event.type === "text") text += event.text;
  }
  if (!text.trim()) throw new AIProviderError("unavailable", "The provider returned an empty answer");
  const raw = draftJson(text);
  if (!raw) throw new GeneratorError("The model did not answer with a draft");
  return validateDraft(raw, catalog, request.timezone, providedText(request));
}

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
