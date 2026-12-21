import { ArrowRight, Info, Link as LinkIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockHeader, CodeBlockTitle } from "@/components/ui/code-block";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { DocBlock, DocCode, DocSection } from "@/lib/api-docs";

/** The guide's inline marks: **bold** and `code`. */
export function Inline({ text }: { text: string }) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i): ReactNode => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i} className="font-semibold text-foreground">{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={i} className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">{part.slice(1, -1)}</code>;
    return part;
  });
}

export function Code({ title, code }: { title: string; code: string }) {
  return (
    <CodeBlock>
      <CodeBlockHeader>
        <CodeBlockTitle className="font-mono text-xs">{title}</CodeBlockTitle>
        <CodeBlockActions>
          <CodeBlockCopyButton value={code} />
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeBlockContent className="text-xs sm:text-[13px]">{code}</CodeBlockContent>
    </CodeBlock>
  );
}

/** The same example in several languages: one shown at a time. */
function CodeTabs({ items }: { items: DocCode[] }) {
  return (
    <Tabs defaultValue={items[0]!.title} className="gap-3">
      <TabsList>
        {items.map((c) => (
          <TabsTrigger key={c.title} value={c.title}>
            {c.title}
          </TabsTrigger>
        ))}
      </TabsList>
      {items.map((c) => (
        <TabsContent key={c.title} value={c.title}>
          <Code title={c.title} code={c.code} />
        </TabsContent>
      ))}
    </Tabs>
  );
}

export function DataTable({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="overflow-hidden rounded-xl border">
      <Table>
        <TableHeader className="bg-muted/50">
          <TableRow>
            {head.map((h) => (
              <TableHead key={h}>{h}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, i) => (
            <TableRow key={i}>
              {row.map((cell, j) => (
                <TableCell key={j} className="align-top whitespace-normal text-muted-foreground first:min-w-40 first:text-foreground">
                  <Inline text={cell} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function Block({ block }: { block: DocBlock }) {
  switch (block.kind) {
    case "p":
      return (
        <p className="text-base leading-7 text-foreground/85 text-pretty">
          <Inline text={block.text} />
        </p>
      );
    case "list":
      return (
        <ul className="flex list-disc flex-col gap-2.5 pl-5 text-base leading-7 text-foreground/85 marker:text-muted-foreground">
          {block.items.map((item, i) => (
            <li key={i}>
              <Inline text={item} />
            </li>
          ))}
        </ul>
      );
    case "code":
      return <Code title={block.title} code={block.code} />;
    case "codeTabs":
      return <CodeTabs items={block.items} />;
    case "table":
      return <DataTable head={block.head} rows={block.rows} />;
    case "cards":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {block.items.map((item) => {
            const card = (
              <Card size="sm" className={item.href ? "h-full transition-colors group-hover:bg-muted/50" : "h-full"}>
                <CardHeader>
                  <CardTitle className="flex items-center gap-1 text-sm">
                    {item.title}
                    {item.href && <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />}
                  </CardTitle>
                  <CardDescription className="leading-6">
                    <Inline text={item.text} />
                  </CardDescription>
                  {item.href && <span className="pt-1 text-sm font-medium text-primary group-hover:underline">Read more</span>}
                </CardHeader>
              </Card>
            );
            return item.href ? (
              <Link key={item.title} href={item.href} className="group rounded-xl focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none">
                {card}
              </Link>
            ) : (
              <div key={item.title}>{card}</div>
            );
          })}
        </div>
      );
    case "steps":
      return (
        <ol className="flex flex-col gap-8">
          {block.items.map((step, i) => (
            <li key={step.title} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-4">
              <span aria-hidden className="flex size-8 items-center justify-center rounded-full border bg-muted text-sm font-semibold tabular-nums">
                {i + 1}
              </span>
              <div className="flex min-w-0 flex-col gap-3 pt-1">
                <h3 className="font-semibold">{step.title}</h3>
                <p className="leading-7 text-foreground/85">
                  <Inline text={step.text} />
                </p>
                {step.code && <Code title={step.code.title} code={step.code.code} />}
              </div>
            </li>
          ))}
        </ol>
      );
    case "note":
      return (
        <Alert>
          <Info aria-hidden />
          <AlertTitle>{block.title}</AlertTitle>
          <AlertDescription>
            <p>
              <Inline text={block.text} />
            </p>
          </AlertDescription>
        </Alert>
      );
  }
}

/** A section heading people can link to. */
export function SectionHeading({ id, title, lead }: { id: string; title: string; lead?: string }) {
  return (
    <div className="flex flex-col gap-2">
      <h2 className="group flex items-center gap-2 text-2xl font-semibold tracking-tight">
        {title}
        <a href={`#${id}`} aria-label={`Link to ${title}`} className="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100">
          <LinkIcon className="size-4" aria-hidden />
        </a>
      </h2>
      {lead && <p className="text-lg leading-7 text-muted-foreground text-pretty">{lead}</p>}
    </div>
  );
}

export function DocSectionView({ section }: { section: DocSection }) {
  return (
    <section id={section.id} className="flex scroll-mt-28 flex-col gap-6 border-t pt-12 first:border-t-0 first:pt-0">
      <SectionHeading id={section.id} title={section.title} lead={section.lead} />
      {section.blocks.map((block, i) => (
        <Block key={i} block={block} />
      ))}
    </section>
  );
}
