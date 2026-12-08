import type { Metadata } from "next";
import Link from "next/link";
import { FinalCta } from "@/components/marketing/final-cta";
import { UseCaseGrid } from "@/components/marketing/use-case-grid";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";

export const metadata: Metadata = {
  title: "AI employee use cases: Avoxbot",
  description: "What AI employees do for sales, retention and support teams, on calls, WhatsApp, web chat and email. Listen to each one.",
  alternates: { canonical: "/use-cases" },
};

export default function UseCasesPage() {
  return (
    <>
      <section className="mx-auto flex max-w-6xl flex-col gap-12 px-4 pt-10 pb-24">
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link href="/">Home</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>Use cases</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <div className="mx-auto flex max-w-2xl flex-col items-center gap-4 text-center">
          <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-6xl">What an AI employee can take on</h1>
          <p className="text-lg text-muted-foreground text-pretty">
            Jobs that sales, retention and support teams hand to Avoxbot, on calls, WhatsApp and web chat. Pick one to hear it handled.
          </p>
        </div>
        <UseCaseGrid />
      </section>
      <FinalCta />
    </>
  );
}
