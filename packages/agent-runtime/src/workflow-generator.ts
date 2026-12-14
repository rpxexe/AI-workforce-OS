// Describe-the-workflow: turns an admin's plain-language description into a draft workflow. One model call, then
// every node is checked against what the workspace has. Nothing is saved here; the editor shows what is left to fill.
import { AIProviderError, type AIProvider } from "@workforce/ai-provider";
import {
  BRANCHES,
  NODE_LABELS,
  NODE_TYPES,
  nodeConfigJsonSchema,
  WORKFLOW_TOOL_NAMES,
  WORKFLOW_GENERATE_STEPS,
  workflowDefinitionSchema,
  type GeneratedWorkflow,
  type GenerateWorkflow,
  type NodeType,
  type WorkflowEdge,
  type WorkflowGenerateEvent,
  type WorkflowGenerateStep,
  type WorkflowNode,
} from "@workforce/shared";
import { draftJson, GeneratorError, sameQuestion, stringValue } from "./generator.ts";

/** The employees a draft may name; nothing else in the workspace is offered. */
export type WorkflowCatalog = { employees: { id: string; name: string; role: string }[] };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const NODE_ID = /^[a-z][a-z0-9_]{0,62}$/;
/** Fields that say who is contacted or called: kept only as a {{...}} value or as the owner wrote them. */
const TARGETS: Partial<Record<NodeType, string[]>> = {
  voice_call: ["to"],
  call_list: ["phone"],
  message: ["to"],
  crm_update: ["customer"],
  ai_employee: ["customer"],
  http_request: ["url"],
  webhook: ["url"],
};
/** Spacing of the drawn graph: a row per step from the trigger. */
const ROW = 150;
const COLUMN = 260;
const MAX_QUESTIONS = 3;
/** Steps that run as an employee and cannot run without one. */
const NEEDS_EMPLOYEE: NodeType[] = ["ai_employee", "tool", "voice_call"];
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);

const prompt = (catalog: WorkflowCatalog) => `You build automation workflows for businesses. From the owner's description, draft one workflow.
Answer with one JSON object and nothing else:
{"name": "at most 80 characters", "description": "one sentence, at most 500 characters",
 "nodes": [{"id": "lower_case_id", "type": "a node type", "name": "short label", "config": {settings matching that type's schema}}],
 "edges": [{"source": "node id", "target": "node id", "branch": "yes or no, only out of a condition"}],
 "missing": ["up to ${MAX_QUESTIONS} questions to the owner about what you could not tell from the description"]}
Rules:
- Exactly one "trigger" node, first. Use kind "webhook" when something outside starts it (a form, a new lead), else "manual".
- Every path ends at an "end" node. A condition has exactly one "yes" and one "no" edge; every other node but End has exactly one edge out. No loops.
- Text fields may use {{trigger.<field>}} for the data the workflow starts with and {{steps.<node id>.<field>}} for an earlier step's result.
- Never make up URLs, email addresses or phone numbers: use {{trigger...}} or what the owner wrote, else leave the field "".
- Use only employee ids from the list; leave employeeId "" if none fits. Tool steps run one of: ${WORKFLOW_TOOL_NAMES.join(", ")}.
- At most 20 nodes. Keep it as simple as the description allows.
- Ask in "missing" only what you truly cannot decide and that matters (who to email, which employee, how long to wait); an empty list is normal.
  Each question is one short sentence about one thing, at most 15 words, in the owner's language; put your best guess in it when you have one.
- Never ask again, in any wording, a question the owner answered or chose not to answer; use the answers in the draft.

Node types (type | settings schema):
${NODE_TYPES.filter((t) => t !== "call_list").map((t) => `- ${t} (${NODE_LABELS[t]}) | ${nodeConfigJsonSchema(t)}`).join("\n")}

Employees (id: name, role):
${catalog.employees.map((e) => `- ${e.id}: ${e.name}, ${e.role}`).join("\n") || "(none)"}`;

/** Keeps only what is well formed and what the workspace has; the rest is dropped or left empty for the admin to fill. */
export function validateWorkflowDraft(raw: unknown, catalog: WorkflowCatalog, provided: string): GeneratedWorkflow {
  const o = isRecord(raw) ? raw : {};
  const employees = new Set(catalog.employees.map((e) => e.id));
  const said = provided.toLowerCase();
  const nodes: WorkflowNode[] = [];
  // What had to be emptied, asked about first: the admin can answer instead of hunting for it in the editor.
  const questions: string[] = [];
  for (const n of Array.isArray(o.nodes) ? o.nodes.slice(0, 100) : []) {
    if (!isRecord(n) || typeof n.id !== "string" || !NODE_ID.test(n.id) || nodes.some((x) => x.id === n.id)) continue;
    if (!(NODE_TYPES as readonly unknown[]).includes(n.type)) continue;
    const type = n.type as NodeType;
    const config = { ...(isRecord(n.config) ? n.config : {}) };
    const name = typeof n.name === "string" && n.name.trim() ? n.name.trim().slice(0, 80) : NODE_LABELS[type];
    if ("employeeId" in config && !employees.has(String(config.employeeId))) config.employeeId = "";
    if (NEEDS_EMPLOYEE.includes(type) && !config.employeeId && catalog.employees.length > 0)
      questions.push(`Which employee should run the "${name}" step?`);
    for (const field of TARGETS[type] ?? []) {
      const v = typeof config[field] === "string" ? config[field].trim() : "";
      config[field] = v.includes("{{") || (v !== "" && said.includes(v.toLowerCase())) ? v : "";
      if (v !== "" && config[field] === "") questions.push(`What ${field === "url" ? "URL" : "address or number"} should the "${name}" step use?`);
    }
    nodes.push({ id: n.id, type, name, position: { x: 0, y: 0 }, config });
  }
  if (nodes.length === 0) throw new GeneratorError("The model did not answer with a workflow");

  const ids = new Set(nodes.map((n) => n.id));
  const edges: WorkflowEdge[] = [];
  for (const e of Array.isArray(o.edges) ? o.edges.slice(0, 200) : []) {
    if (!isRecord(e) || !ids.has(String(e.source)) || !ids.has(String(e.target))) continue;
    const branch = (BRANCHES as readonly unknown[]).includes(e.branch) ? (e.branch as WorkflowEdge["branch"]) : undefined;
    edges.push({ id: `e${edges.length + 1}`, source: String(e.source), target: String(e.target), ...(branch && { branch }) });
  }
  layout(nodes, edges);
  return {
    name: typeof o.name === "string" && o.name.trim() ? o.name.trim().slice(0, 80) : "New workflow",
    description: typeof o.description === "string" ? o.description.trim().slice(0, 500) : "",
    definition: workflowDefinitionSchema.parse({ nodes, edges }),
    missing: [...new Set([...questions, ...strings(o.missing)].map((q) => q.trim()).filter((q) => q !== "" && q.length <= 300))].slice(0, MAX_QUESTIONS),
  };
}

/** Rows by longest path from the trigger (unreachable nodes go last), centred columns within each row. */
function layout(nodes: WorkflowNode[], edges: WorkflowEdge[]) {
  const depth = new Map<string, number>();
  const trigger = nodes.find((n) => n.type === "trigger") ?? nodes[0]!;
  depth.set(trigger.id, 0);
  // At most one pass per node: enough for any graph without loops, and stops on one with loops.
  for (let pass = 0; pass < nodes.length; pass++)
    for (const e of edges) {
      const d = depth.get(e.source);
      if (d !== undefined && (depth.get(e.target) ?? -1) < d + 1 && d + 1 < nodes.length) depth.set(e.target, d + 1);
    }
  const last = Math.max(...depth.values()) + 1;
  const rows = new Map<number, WorkflowNode[]>();
  for (const n of nodes) {
    const d = depth.get(n.id) ?? last;
    rows.set(d, [...(rows.get(d) ?? []), n]);
  }
  for (const [d, row] of rows) row.forEach((n, i) => (n.position = { x: (i - (row.length - 1) / 2) * COLUMN, y: d * ROW }));
}

/**
 * Reports progress from the model's answer as it streams: a step becomes active when its first key appears (skipped
 * steps are then done), the workflow's name once complete, and each node type as the nodes list reaches it.
 */
export function workflowProgress(emit: (event: WorkflowGenerateEvent) => void) {
  let text = "";
  let at = -1;
  let nodes = 0;
  let named = false;
  const reach = (step: WorkflowGenerateStep) => {
    const to = WORKFLOW_GENERATE_STEPS.indexOf(step);
    if (to <= at) return;
    for (let i = Math.max(at, 0); i < to; i++) emit({ type: "step", step: WORKFLOW_GENERATE_STEPS[i]!, status: "done" });
    emit({ type: "step", step, status: "active" });
    at = to;
  };
  reach("read");
  return {
    feed(chunk: string) {
      text += chunk;
      const nodesAt = text.search(/"nodes"\s*:/);
      const edgesAt = text.search(/"edges"\s*:/);
      // The workflow's own name comes before its nodes; a node's "name" is not it.
      const head = nodesAt >= 0 ? text.slice(0, nodesAt) : text;
      if (/"(name|description)"\s*:/.test(head)) reach("outline");
      const name = stringValue(head, "name");
      if (name && !named) {
        named = true;
        emit({ type: "thought", text: `Named it "${name}"` });
      }
      if (nodesAt >= 0) {
        reach("steps");
        const list = text.slice(nodesAt, edgesAt > nodesAt ? edgesAt : undefined);
        const types = [...list.matchAll(/"type"\s*:\s*"([a-z_]+)"/g)].map((m) => m[1]).filter((t): t is NodeType => (NODE_TYPES as readonly string[]).includes(t!));
        for (; nodes < types.length; nodes++) emit({ type: "node", nodeType: types[nodes]! });
      }
      if (edgesAt >= 0) reach("connections");
      if (/"missing"\s*:/.test(text)) reach("questions");
    },
    checking: () => reach("check"),
    finished: () => {
      if (at >= 0) emit({ type: "step", step: WORKFLOW_GENERATE_STEPS[at]!, status: "done" });
    },
  };
}

/** Writes a draft workflow from the description. Throws AIProviderError when the model fails, GeneratorError on an unusable answer. */
export async function generateWorkflow(input: {
  provider: AIProvider;
  request: GenerateWorkflow;
  catalog: WorkflowCatalog;
  timeoutMs: number;
  /** Progress as the answer streams (the streaming route); the validated draft is the return value either way. */
  onEvent?: (event: WorkflowGenerateEvent) => void;
}): Promise<GeneratedWorkflow> {
  const progress = input.onEvent && workflowProgress(input.onEvent);
  const { description, answers } = input.request;
  const answered = answers.filter((a) => a.answer !== "");
  const skipped = answers.filter((a) => a.answer === "");
  // Each round drafts the whole workflow again: nothing is created yet, so there are no hand edits to keep.
  const content = [
    description,
    answered.length > 0 && `Answers to your questions:\n${answered.map((a) => `Q: ${a.question}\nA: ${a.answer}`).join("\n")}`,
    skipped.length > 0 && `Questions the owner chose not to answer (decide yourself or leave the setting empty):\n${skipped.map((a) => `- ${a.question}`).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  let text = "";
  for await (const event of input.provider.stream({
    system: prompt(input.catalog),
    messages: [{ role: "user", content }],
    signal: AbortSignal.timeout(input.timeoutMs),
  }))
    if (event.type === "text") {
      text += event.text;
      progress?.feed(event.text);
    }
  if (!text.trim()) throw new AIProviderError("unavailable", "The provider returned an empty answer");
  const raw = draftJson(text);
  if (!raw) throw new GeneratorError("The model did not answer with a workflow");
  progress?.checking();
  // Addresses count as the owner's if they are in the description or an answer.
  const draft = validateWorkflowDraft(raw, input.catalog, [description, ...answered.map((a) => a.answer)].join("\n"));
  const asked = new Set(answers.map((a) => sameQuestion(a.question)));
  progress?.finished();
  return { ...draft, missing: draft.missing.filter((q) => !asked.has(sameQuestion(q))) };
}
