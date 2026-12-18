import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CopyPage } from "@/components/docs/copy-page";
import { DataTable, DocSectionView } from "@/components/docs/doc-blocks";
import { DocNav } from "@/components/docs/doc-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { anchor, type RefField, type RefOperation } from "@/lib/api-reference";
import { API_URL, docsSite, hrefOf } from "@/lib/docs-site";

type Props = PageProps<"/docs/[[...slug]]">;
const slugOf = async (props: Props) => ((await props.params).slug ?? []).join("/");

function find(slug: string) {
  const site = docsSite();
  const index = site.links.findIndex((l) => l.slug === slug);
  return index < 0 ? null : { site, index, page: site.pages[index]!, link: site.links[index]! };
}

export function generateStaticParams() {
  return docsSite().links.map((l) => ({ slug: l.slug ? l.slug.split("/") : [] }));
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const found = find(await slugOf(props));
  if (!found) return {};
  const description = found.page.kind === "guide" ? found.page.page.description : `The ${found.link.title} endpoints of the API: permissions, parameters and fields.`;
  return { title: `${found.link.title} · Avoxbot docs`, description, alternates: { canonical: hrefOf(found.link.slug) } };
}

const fieldRows = (fields: RefField[]) => fields.map((f) => [`\`${f.name}\``, f.where, f.type, f.required ? "Yes" : "No", f.description || "-"]);
const FIELD_HEAD = ["Field", "In", "Type", "Required", "About"];

function Operation({ op }: { op: RefOperation }) {
  return (
    <Card id={anchor(op.id)} className="scroll-mt-28">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 font-mono text-sm">
          <Badge variant={op.method === "GET" ? "secondary" : op.method === "DELETE" ? "destructive" : "default"}>{op.method}</Badge>
          <span className="break-all">{op.path}</span>
        </CardTitle>
        <CardDescription className="flex flex-col gap-3">
          <span className="text-base text-foreground/85">{op.summary}</span>
          <span className="flex flex-wrap gap-2">
            <Badge variant="outline">Permission: {op.scope}</Badge>
            <Badge variant="outline">
              Answers {op.status}
              {op.stream ? ", server-sent events" : ""}
            </Badge>
            {op.idempotent && <Badge variant="outline">Idempotency-Key</Badge>}
          </span>
        </CardDescription>
      </CardHeader>
      {op.fields.length > 0 && (
        <CardContent>
          <DataTable head={FIELD_HEAD} rows={fieldRows(op.fields)} />
        </CardContent>
      )}
    </Card>
  );
}

export default async function DocsPage(props: Props) {
  const found = find(await slugOf(props));
  if (!found) notFound();
  const { site, index, page, link } = found;
  const prev = site.links[index - 1];
  const next = site.links[index + 1];

  let toc: { id: string; title: string }[];
  let body: React.ReactNode;
  if (page.kind === "guide") {
    toc = page.page.sections.map((s) => ({ id: s.id, title: s.title }));
    body = page.page.sections.map((s) => <DocSectionView key={s.id} section={s} />);
  } else if (page.tag) {
    const ops = site.ref.groups.find((g) => g.tag === page.tag)!.operations;
    toc = ops.map((o) => ({ id: anchor(o.id), title: `${o.method} ${o.path.replace(/^\/v1/, "")}` }));
    body = (
      <div className="flex flex-col gap-4">
        {ops.map((op) => (
          <Operation key={op.id} op={op} />
        ))}
      </div>
    );
  } else {
    toc = site.ref.events.map((e) => ({ id: anchor(e.type), title: e.type }));
    body = (
      <div className="flex flex-col gap-4">
        {site.ref.events.map((e) => (
          <Card key={e.type} id={anchor(e.type)} className="scroll-mt-28">
            <CardHeader>
              <CardTitle className="font-mono text-sm">{e.type}</CardTitle>
              <CardDescription>{e.label}</CardDescription>
            </CardHeader>
            {e.fields.length > 0 && (
              <CardContent>
                <DataTable head={FIELD_HEAD} rows={fieldRows(e.fields)} />
              </CardContent>
            )}
          </Card>
        ))}
      </div>
    );
  }
  const description =
    page.kind === "guide"
      ? page.page.description
      : page.tag
        ? `Every ${link.title.toLowerCase()} endpoint at ${API_URL}/v1, with the permission its key needs and the fields it takes.`
        : "Each event is sent as { id, type, createdAt, workspaceId, data }. The tables list the fields of data.";

  return (
    <div className="grid gap-10 xl:grid-cols-[minmax(0,1fr)_13rem]">
      <article className="flex min-w-0 max-w-3xl flex-col gap-10">
        <header className="flex flex-col gap-4">
          <p className="text-sm font-medium text-primary">{link.group}</p>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{link.title}</h1>
            <CopyPage markdownPath={`/docs/md${link.slug ? `/${link.slug}` : ""}`} />
          </div>
          <p className="text-lg leading-7 text-muted-foreground text-pretty">{description}</p>
        </header>
        {body}
        <nav aria-label="Previous and next page" className="flex items-center justify-between gap-4 border-t pt-8">
          {prev ? (
            <Button asChild variant="ghost" className="h-auto flex-col items-start gap-1 py-2">
              <Link href={hrefOf(prev.slug)}>
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <ChevronLeft className="size-3" aria-hidden /> Previous
                </span>
                <span>{prev.title}</span>
              </Link>
            </Button>
          ) : (
            <span />
          )}
          {next && (
            <Button asChild variant="ghost" className="h-auto flex-col items-end gap-1 py-2">
              <Link href={hrefOf(next.slug)}>
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  Next <ChevronRight className="size-3" aria-hidden />
                </span>
                <span>{next.title}</span>
              </Link>
            </Button>
          )}
        </nav>
      </article>
      <DocNav items={toc} />
    </div>
  );
}
