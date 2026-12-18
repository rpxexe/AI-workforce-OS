import type { Metadata } from "next";
import { DocNav, DocSectionView } from "@/components/docs/doc-blocks";
import { API_URL, DocsHeader } from "@/components/docs/docs-header";
import { apiGuide } from "@/lib/api-docs";

export const metadata: Metadata = {
  title: "Developers: API, webhooks and SDKs · Avoxbot",
  description: "Connect your software to your AI employees: the REST API, signed webhooks and the TypeScript and Python SDKs.",
  alternates: { canonical: "/docs" },
};

export default function DocsPage() {
  const sections = apiGuide(API_URL);
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-12 px-4 pt-10 pb-24">
      <DocsHeader active="guide" title="Build on your AI employees" text="The API, webhooks and SDKs: what you can do with them and how." />
      <div className="grid gap-12 lg:grid-cols-[12rem_minmax(0,1fr)]">
        <DocNav items={sections} />
        <div className="flex min-w-0 max-w-3xl flex-col gap-16">
          {sections.map((s) => (
            <DocSectionView key={s.id} section={s} />
          ))}
        </div>
      </div>
    </div>
  );
}
