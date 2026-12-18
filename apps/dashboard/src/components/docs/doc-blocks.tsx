import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockHeader, CodeBlockTitle } from "@/components/ui/code-block";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { DocBlock, DocSection } from "@/lib/api-docs";

/** The guide's inline marks: **bold** and `code`. */
export function Inline({ text }: { text: string }) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i): ReactNode => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i} className="font-medium text-foreground">{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] text-foreground">{part.slice(1, -1)}</code>;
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

export function DataTable({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="overflow-hidden rounded-xl border">
      <Table>
        <TableHeader>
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
                <TableCell key={j} className="align-top whitespace-normal text-muted-foreground first:min-w-40">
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
        <p className="leading-relaxed text-muted-foreground text-pretty">
          <Inline text={block.text} />
        </p>
      );
    case "list":
      return (
        <ul className="flex list-disc flex-col gap-2 pl-5 leading-relaxed text-muted-foreground marker:text-muted-foreground/60">
          {block.items.map((item, i) => (
            <li key={i}>
              <Inline text={item} />
            </li>
          ))}
        </ul>
      );
    case "code":
      return <Code title={block.title} code={block.code} />;
    case "table":
      return <DataTable head={block.head} rows={block.rows} />;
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

export function DocSectionView({ section }: { section: DocSection }) {
  return (
    <section id={section.id} className="flex scroll-mt-28 flex-col gap-5">
      <div className="flex flex-col gap-2">
        <h2 className="text-2xl font-semibold tracking-tight">{section.title}</h2>
        <p className="text-muted-foreground text-pretty">{section.lead}</p>
      </div>
      {section.blocks.map((block, i) => (
        <Block key={i} block={block} />
      ))}
    </section>
  );
}

/** The page's sections, beside the content on wide screens. */
export function DocNav({ items }: { items: { id: string; title: string }[] }) {
  return (
    <nav aria-label="On this page" className="hidden lg:sticky lg:top-28 lg:block lg:self-start">
      <ul className="flex flex-col gap-1 text-sm">
        {items.map((item) => (
          <li key={item.id}>
            <a href={`#${item.id}`} className="block rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
              {item.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
