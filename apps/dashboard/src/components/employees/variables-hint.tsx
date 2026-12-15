"use client";

import { BUILT_IN_VARIABLES, variablesIn } from "@workforce/shared";
import { Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const BUILT_IN = new Set<string>(BUILT_IN_VARIABLES);

/** The {{tags}} the employee's texts use, and where each value comes from. Nothing when there are none. */
export function VariablesHint({ texts }: { texts: string[] }) {
  const keys = variablesIn(texts.join("\n"));
  if (keys.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
      <span>Variables used:</span>
      {keys.map((key) => (
        <Badge key={key} variant={BUILT_IN.has(key) ? "secondary" : "outline"} className="font-mono">
          {`{{${key}}}`}
          <span className="font-sans text-muted-foreground">{BUILT_IN.has(key) ? "built in" : "from calls or the API"}</span>
        </Badge>
      ))}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className="size-5 text-muted-foreground" aria-label="Where variable values come from">
            <Info className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">
          Built-in values ({BUILT_IN_VARIABLES.join(", ")}) are filled in for you. Others come from a call&apos;s lead details
          or from <code>variables</code> sent with an API message. A tag with no value is left out.
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
