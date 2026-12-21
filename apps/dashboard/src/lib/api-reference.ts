// The endpoint reference, built from the API's own contract (openApiDocument), so it always matches what the server accepts.
// Shared by the /docs/reference page and the Word document. No "@/" imports: the export script runs this file on Node directly.
import { openApiDocument, WEBHOOK_EVENT_LABELS, type WebhookEventType } from "@workforce/shared";

type Schema = { type?: string | string[]; enum?: unknown[]; const?: unknown; items?: Schema; anyOf?: Schema[]; oneOf?: Schema[]; properties?: Record<string, Schema>; required?: string[]; description?: string; format?: string; default?: unknown; minimum?: number; maximum?: number; maxLength?: number };
export type RefField = { name: string; where: "path" | "query" | "header" | "body"; type: string; required: boolean; description: string };
export type RefOperation = { id: string; method: string; path: string; summary: string; scope: string; fields: RefField[]; status: string; stream: boolean; idempotent: boolean };
export type RefGroup = { tag: string; operations: RefOperation[] };
export type RefEvent = { type: string; label: string; fields: RefField[] };

/** A short type name for a JSON schema: "string", "integer (1-100)", "a | b", "object[]". */
export function typeName(s: Schema | undefined): string {
  if (!s) return "any";
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(" | ");
  const options = s.anyOf ?? s.oneOf;
  if (options) return [...new Set(options.map(typeName))].join(" | ");
  const t = Array.isArray(s.type) ? s.type.join(" | ") : s.type;
  if (t === "array") return `${typeName(s.items)}[]`;
  const range = s.minimum !== undefined || s.maximum !== undefined ? ` (${s.minimum ?? ""}-${s.maximum ?? ""})` : "";
  return `${t ?? "object"}${s.format ? `, ${s.format}` : ""}${range}`;
}

const fieldsOf = (s: Schema | undefined, where: RefField["where"]): RefField[] =>
  Object.entries(s?.properties ?? {}).map(([name, p]) => ({
    name,
    where,
    type: typeName(p),
    required: (s?.required ?? []).includes(name),
    description: [p.description, p.default !== undefined ? `Default ${JSON.stringify(p.default)}.` : ""].filter(Boolean).join(" "),
  }));

type Operation = {
  operationId: string;
  tags: string[];
  summary: string;
  "x-scope": string;
  parameters?: { name: string; in: "path" | "query" | "header"; required: boolean; schema: Schema }[];
  requestBody?: { content: { "application/json": { schema: Schema } } };
  responses: Record<string, { content?: Record<string, unknown> }>;
};

export function apiReference(serverUrl?: string): { groups: RefGroup[]; events: RefEvent[] } {
  const doc = openApiDocument(serverUrl);
  const groups = new Map<string, RefOperation[]>();
  for (const [path, methods] of Object.entries(doc.paths))
    for (const [method, raw] of Object.entries(methods)) {
      const op = raw as Operation;
      const [status, ok] = Object.entries(op.responses)[0]!;
      const fields = [
        ...(op.parameters ?? []).map((p) => ({ name: p.name, where: p.in, type: typeName(p.schema), required: p.required, description: p.schema.description ?? "" })),
        ...fieldsOf(op.requestBody?.content["application/json"].schema, "body"),
      ];
      const list = groups.get(op.tags[0]!) ?? [];
      list.push({
        id: op.operationId,
        method: method.toUpperCase(),
        path,
        summary: op.summary,
        scope: op["x-scope"],
        fields,
        status,
        stream: Boolean(ok.content?.["text/event-stream"]),
        idempotent: (op.parameters ?? []).some((p) => p.name === "Idempotency-Key"),
      });
      groups.set(op.tags[0]!, list);
    }
  const events = Object.entries(doc.webhooks).map(([type, hook]) => {
    const envelope = (hook as { post: { requestBody: { content: { "application/json": { schema: Schema } } } } }).post.requestBody.content["application/json"].schema;
    return { type, label: WEBHOOK_EVENT_LABELS[type as WebhookEventType] ?? "Sent by Send test", fields: fieldsOf(envelope.properties?.data, "body") };
  });
  return { groups: [...groups].map(([tag, operations]) => ({ tag, operations })), events };
}

export const anchor = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

/** The reference as Markdown: for "Copy page" and for AI assistants. */
export function referenceMarkdown({ groups, events }: ReturnType<typeof apiReference>, baseUrl: string) {
  const fields = (list: RefField[]) =>
    list.length === 0
      ? ""
      : `\n\n| Field | In | Type | Required | About |\n| --- | --- | --- | --- | --- |\n${list.map((f) => `| \`${f.name}\` | ${f.where} | ${f.type.replace(/\|/g, "\\|")} | ${f.required ? "Yes" : "No"} | ${f.description || "-"} |`).join("\n")}`;
  const ops = groups.map((g) => [`## ${g.tag}`, ...g.operations.map((o) => `### ${o.method} ${o.path}\n\n${o.summary}. Permission \`${o.scope}\`; answers ${o.status}${o.stream ? " as server-sent events" : ""}${o.idempotent ? "; accepts Idempotency-Key" : ""}.${fields(o.fields)}`)].join("\n\n"));
  const hooks = ["## Webhook events", "Each is sent as `{ id, type, createdAt, workspaceId, data }`; the tables list the fields of `data`.", ...events.map((e) => `### ${e.type}\n\n${e.label}.${fields(e.fields)}`)];
  return [`# API reference`, `Base URL: ${baseUrl}. Authenticate with \`Authorization: Bearer <API key>\`.`, ...ops, ...hooks].join("\n\n") + "\n";
}
