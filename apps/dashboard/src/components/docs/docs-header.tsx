import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { CopyPage } from "@/components/docs/copy-page";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "");

/** Breadcrumb, title and the switch between the guide and the reference. */
export function DocsHeader({ active, title, text }: { active: "guide" | "reference"; title: string; text: string }) {
  const markdownPath = active === "guide" ? "/docs/md" : "/docs/reference/md";
  return (
    <div className="flex flex-col gap-8">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink asChild>
              <Link href="/">Home</Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            {active === "guide" ? (
              <BreadcrumbPage>Developers</BreadcrumbPage>
            ) : (
              <BreadcrumbLink asChild>
                <Link href="/docs">Developers</Link>
              </BreadcrumbLink>
            )}
          </BreadcrumbItem>
          {active === "reference" && (
            <>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>API reference</BreadcrumbPage>
              </BreadcrumbItem>
            </>
          )}
        </BreadcrumbList>
      </Breadcrumb>
      <div className="flex flex-col gap-4">
        <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">{title}</h1>
        <p className="max-w-2xl text-lg text-muted-foreground text-pretty">{text}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b pb-4">
        <Button asChild size="sm" variant={active === "guide" ? "secondary" : "ghost"}>
          <Link href="/docs" aria-current={active === "guide" ? "page" : undefined}>
            Guide
          </Link>
        </Button>
        <Button asChild size="sm" variant={active === "reference" ? "secondary" : "ghost"}>
          <Link href="/docs/reference" aria-current={active === "reference" ? "page" : undefined}>
            API reference
          </Link>
        </Button>
        <Button asChild size="sm" variant="ghost">
          <a href={`${API_URL}/v1/openapi.json`} target="_blank" rel="noreferrer">
            OpenAPI
            <ArrowUpRight aria-hidden />
          </a>
        </Button>
        <div className="ml-auto">
          <CopyPage markdownPath={markdownPath} />
        </div>
      </div>
    </div>
  );
}
