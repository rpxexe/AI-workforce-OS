// The docs site's pages in reading order: the guide pages, then one reference page per API area and the webhook events.
import { DOC_GROUPS, docPages, type DocPage } from "./api-docs.ts";
import { anchor, apiReference } from "./api-reference.ts";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "");

export type SiteLink = { slug: string; title: string; group: string };
export type SitePage = { kind: "guide"; page: DocPage } | { kind: "reference"; slug: string; title: string; tag: string | null };

export function docsSite() {
  // Reading order follows DOC_GROUPS, so the sidebar and the Previous/Next links agree.
  const order: readonly string[] = DOC_GROUPS;
  const guide = docPages(API_URL).sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
  const ref = apiReference(API_URL);
  const reference: SitePage[] = [
    ...ref.groups.map((g) => ({ kind: "reference" as const, slug: `api/${anchor(g.tag)}`, title: g.tag, tag: g.tag })),
    { kind: "reference", slug: "api/webhook-events", title: "Webhook events", tag: null },
  ];
  const pages: SitePage[] = [...guide.map((page) => ({ kind: "guide" as const, page })), ...reference];
  const linkOf = (p: SitePage): SiteLink => (p.kind === "guide" ? { slug: p.page.slug, title: p.page.title, group: p.page.group } : { slug: p.slug, title: p.title, group: "API reference" });
  const links = pages.map(linkOf);
  const groups = [...DOC_GROUPS, "API reference"].map((group) => ({ group, links: links.filter((l) => l.group === group) }));
  return { pages, links, groups, ref };
}

export const hrefOf = (slug: string) => (slug ? `/docs/${slug}` : "/docs");

export type SearchEntry = { title: string; group: string; href: string; text: string };

/** Everything the docs search box finds: pages, their sections, and each endpoint and event. */
export function searchIndex(): SearchEntry[] {
  const { pages, ref } = docsSite();
  const out: SearchEntry[] = [];
  for (const p of pages) {
    if (p.kind === "guide") {
      const href = hrefOf(p.page.slug);
      out.push({ title: p.page.title, group: p.page.group, href, text: p.page.description });
      for (const s of p.page.sections) out.push({ title: s.title, group: p.page.title, href: `${href}#${s.id}`, text: s.lead ?? "" });
    }
  }
  for (const g of ref.groups)
    for (const o of g.operations) out.push({ title: `${o.method} ${o.path}`, group: `API reference · ${g.tag}`, href: `/docs/api/${anchor(g.tag)}#${anchor(o.id)}`, text: `${o.summary} ${o.scope}` });
  for (const e of ref.events) out.push({ title: e.type, group: "Webhook events", href: `/docs/api/webhook-events#${anchor(e.type)}`, text: e.label });
  return out;
}
