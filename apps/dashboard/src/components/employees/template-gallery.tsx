"use client";

import { MARKETPLACE_CATEGORIES, type MarketplaceCategory, type ToolInfo } from "@workforce/shared";
import Link from "next/link";
import { useState } from "react";
import { EmployeeAvatar } from "@/components/employees/meta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApiQuery } from "@/lib/api";
import { templatesIn } from "@/lib/templates";

/** Full-config templates by category; "Use template" opens New employee with the template in the form. */
export function TemplateGallery({ workspaceId, columns = "lg:grid-cols-3" }: { workspaceId: string; columns?: string }) {
  const [category, setCategory] = useState<MarketplaceCategory | "all">("all");
  const catalog = useApiQuery<ToolInfo[]>(`/workspaces/${workspaceId}/tools`);
  const title = (name: string) => catalog.data?.find((t) => t.name === name)?.title ?? name.replaceAll("_", " ");

  return (
    <div className="flex flex-col gap-4">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={category}
        onValueChange={(v) => v && setCategory(v as MarketplaceCategory | "all")}
        className="flex-wrap justify-start"
        aria-label="Template category"
      >
        <ToggleGroupItem value="all">All</ToggleGroupItem>
        {Object.entries(MARKETPLACE_CATEGORIES).map(([key, label]) => (
          <ToggleGroupItem key={key} value={key}>
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${columns}`}>
        {templatesIn(category).map((t) => (
          <Card key={t.key} className="gap-3">
            <CardHeader className="flex flex-row items-start gap-3">
              <EmployeeAvatar avatar={t.config.avatar} />
              <div className="flex min-w-0 flex-col gap-1">
                <CardTitle className="text-sm">{t.name}</CardTitle>
                <CardDescription className="text-xs">{t.summary}</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-1">
              {t.tools.map((tool) => (
                <Badge key={tool.name} variant="secondary">
                  {title(tool.name)}
                </Badge>
              ))}
              {t.setUpLater.map((name) => (
                <Badge key={name} variant="outline" title="Needs your settings: add it on the employee's Tools card">
                  {title(name)} (set up later)
                </Badge>
              ))}
            </CardContent>
            <CardFooter className="mt-auto">
              <Button variant="outline" size="sm" asChild>
                <Link href={`/employees/new?template=${t.key}`}>Use template</Link>
              </Button>
            </CardFooter>
          </Card>
        ))}
      </div>
    </div>
  );
}
