import { pageMarkdown } from "@/lib/api-docs";
import { referenceMarkdown } from "@/lib/api-reference";
import { API_URL, docsSite } from "@/lib/docs-site";

// Each docs page as Markdown, for "Copy page", "View as Markdown" and AI assistants. /docs/md is the introduction.
export async function GET(_req: Request, ctx: RouteContext<"/docs/md/[[...slug]]">) {
  const slug = ((await ctx.params).slug ?? []).join("/");
  const { pages, ref } = docsSite();
  const page = pages.find((p) => (p.kind === "guide" ? p.page.slug : p.slug) === slug);
  if (!page) return new Response("Not found", { status: 404 });
  const text =
    page.kind === "guide"
      ? pageMarkdown(page.page)
      : referenceMarkdown(page.tag ? { groups: ref.groups.filter((g) => g.tag === page.tag), events: [] } : { groups: [], events: ref.events }, API_URL);
  return new Response(text, { headers: { "content-type": "text/markdown; charset=utf-8" } });
}

export function generateStaticParams() {
  return docsSite().links.map((l) => ({ slug: l.slug ? l.slug.split("/") : [] }));
}
