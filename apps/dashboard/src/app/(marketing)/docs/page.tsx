import type { Metadata } from "next";
import { ArrowRight, Code2, Rocket, Webhook } from "lucide-react";
import { DocSectionView } from "@/components/docs/doc-blocks";
import { DocNav } from "@/components/docs/doc-nav";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { API_URL, DocsHeader } from "@/components/docs/docs-header";
import { apiGuide } from "@/lib/api-docs";

export const metadata: Metadata = {
  title: "Developers: API, webhooks and SDKs · Avoxbot",
  description: "Connect your software to your AI employees: the REST API, signed webhooks and the TypeScript and Python SDKs.",
  alternates: { canonical: "/docs" },
};

export default function DocsPage() {
  const sections = apiGuide(API_URL);
  const start = [
    { href: "#quick-start", icon: Rocket, title: "Quick start", text: "A key and your first answer from an AI employee in three steps." },
    { href: "#webhooks", icon: Webhook, title: "Webhooks", text: "Hear about messages, calls and handoffs the moment they happen." },
    { href: "#sdks", icon: Code2, title: "SDKs", text: "TypeScript and Python clients with retries, paging and streaming." },
  ];
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-12 px-4 pt-10 pb-24">
      <DocsHeader active="guide" title="Build on your AI employees" text="The API, webhooks and SDKs: what you can do with them and how." />
      <div className="grid gap-3 sm:grid-cols-3">
        {start.map((s) => (
          <a key={s.href} href={s.href} className="group rounded-xl focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none">
            <Card className="h-full transition-colors group-hover:bg-muted/50">
              <CardHeader>
                <s.icon className="mb-2 size-5 text-primary" aria-hidden />
                <CardTitle className="flex items-center gap-1">
                  {s.title}
                  <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                </CardTitle>
                <CardDescription>{s.text}</CardDescription>
              </CardHeader>
            </Card>
          </a>
        ))}
      </div>
      <div className="grid gap-12 lg:grid-cols-[12rem_minmax(0,1fr)]">
        <DocNav items={sections} />
        <div className="flex min-w-0 max-w-3xl flex-col gap-12">
          {sections.map((s) => (
            <DocSectionView key={s.id} section={s} />
          ))}
        </div>
      </div>
    </div>
  );
}
