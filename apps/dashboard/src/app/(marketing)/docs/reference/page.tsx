import type { Metadata } from "next";
import { DataTable, SectionHeading } from "@/components/docs/doc-blocks";
import { DocNav } from "@/components/docs/doc-nav";
import { API_URL, DocsHeader } from "@/components/docs/docs-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { anchor, apiReference, type RefField } from "@/lib/api-reference";

export const metadata: Metadata = {
  title: "API reference · Avoxbot",
  description: "Every endpoint of the AI employee API with its permission, parameters and body fields, and every webhook event.",
  alternates: { canonical: "/docs/reference" },
};

const fieldRows = (fields: RefField[]) =>
  fields.map((f) => [`\`${f.name}\``, f.where, f.type, f.required ? "Yes" : "No", f.description || "-"]);

export default function ReferencePage() {
  const { groups, events } = apiReference(API_URL);
  const nav = [...groups.map((g) => ({ id: anchor(g.tag), title: g.tag })), { id: "webhook-events", title: "Webhook events" }];
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-12 px-4 pt-10 pb-24">
      <DocsHeader active="reference" title="API reference" text={`Every endpoint, at ${API_URL}. Each needs an API key with the permission shown. Built from the same contract the server checks requests against.`} />
      <div className="grid gap-12 lg:grid-cols-[12rem_minmax(0,1fr)]">
        <DocNav items={nav} />
        <div className="flex min-w-0 flex-col gap-16">
          {groups.map((g) => (
            <section key={g.tag} id={anchor(g.tag)} className="flex scroll-mt-28 flex-col gap-4">
              <SectionHeading id={anchor(g.tag)} title={g.tag} />
              {g.operations.map((op) => (
                <Card key={op.id} id={anchor(op.id)} className="scroll-mt-28">
                  <CardHeader>
                    <CardTitle className="flex flex-wrap items-center gap-2 font-mono text-sm">
                      <Badge variant={op.method === "GET" ? "secondary" : op.method === "DELETE" ? "destructive" : "default"}>{op.method}</Badge>
                      <span className="break-all">{op.path}</span>
                    </CardTitle>
                    <CardDescription className="flex flex-col gap-2">
                      <span>{op.summary}</span>
                      <span className="flex flex-wrap gap-2">
                        <Badge variant="outline">Permission: {op.scope}</Badge>
                        <Badge variant="outline">Answers {op.status}{op.stream ? ", server-sent events" : ""}</Badge>
                        {op.idempotent && <Badge variant="outline">Idempotency-Key</Badge>}
                      </span>
                    </CardDescription>
                  </CardHeader>
                  {op.fields.length > 0 && (
                    <CardContent>
                      <DataTable head={["Field", "In", "Type", "Required", "About"]} rows={fieldRows(op.fields)} />
                    </CardContent>
                  )}
                </Card>
              ))}
            </section>
          ))}
          <section id="webhook-events" className="flex scroll-mt-28 flex-col gap-4">
            <SectionHeading id="webhook-events" title="Webhook events" />
            <p className="text-muted-foreground">
              Each is sent as <code className="font-mono text-sm">{"{ id, type, createdAt, workspaceId, data }"}</code>. The tables list the fields of <code className="font-mono text-sm">data</code>.
            </p>
            {events.map((e) => (
              <Card key={e.type} id={anchor(e.type)} className="scroll-mt-28">
                <CardHeader>
                  <CardTitle className="font-mono text-sm">{e.type}</CardTitle>
                  <CardDescription>{e.label}</CardDescription>
                </CardHeader>
                {e.fields.length > 0 && (
                  <CardContent>
                    <DataTable head={["Field", "In", "Type", "Required", "About"]} rows={fieldRows(e.fields)} />
                  </CardContent>
                )}
              </Card>
            ))}
          </section>
        </div>
      </div>
    </div>
  );
}
