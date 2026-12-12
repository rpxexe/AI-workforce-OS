"use client";

import { MAX_VARIABLES, VARIABLE_TYPE_LABELS, VARIABLE_TYPES, type CallVariable, type PostCallSettings, type VariableType } from "@workforce/shared";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * Phase B: the information taken from every call (versioned with the employee). Each value is checked against its
 * type after the call, so a number is always a number and a list answer is always one of its options.
 */
export function PostCallVariables({
  value,
  onChange,
  issues,
}: {
  value: PostCallSettings;
  onChange: (next: PostCallSettings) => void;
  issues: Record<string, string>;
}) {
  const vars = value.variables;
  const set = (index: number, patch: Partial<CallVariable>) => onChange({ variables: vars.map((v, i) => (i === index ? { ...v, ...patch } : v)) });
  const error = (index: number, field: string) => issues[`postCall.variables.${index}.${field}`];

  return (
    <Card>
      <CardHeader>
        <CardTitle>After each call</CardTitle>
        <CardDescription>
          Every call gets a summary, the caller&apos;s mood and a lead status. Add the details you want taken from the conversation too, such as a budget or a
          preferred plan. They are sent wherever this employee&apos;s calls go (Channels tab), and workflows can use them.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {issues["postCall.variables"] && <p className="text-sm text-destructive">{issues["postCall.variables"]}</p>}
        {vars.map((v, i) => (
          <div key={i} className="grid gap-3 rounded-md border p-3 sm:grid-cols-[1fr_10rem_auto]">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`var-key-${i}`}>Key</Label>
              <Input
                id={`var-key-${i}`}
                value={v.key}
                placeholder="budget"
                onChange={(e) => set(i, { key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })}
                aria-invalid={!!error(i, "key")}
              />
              {error(i, "key") && <p className="text-sm text-destructive">{error(i, "key")}</p>}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`var-type-${i}`}>Type</Label>
              <Select value={v.type} onValueChange={(type) => set(i, { type: type as VariableType })}>
                <SelectTrigger id={`var-type-${i}`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VARIABLE_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {VARIABLE_TYPE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="self-end"
              aria-label={`Remove ${v.key || "variable"}`}
              onClick={() => onChange({ variables: vars.filter((_, j) => j !== i) })}
            >
              <X aria-hidden />
            </Button>
            <div className="flex flex-col gap-1.5 sm:col-span-3">
              <Label htmlFor={`var-description-${i}`}>What it means (optional)</Label>
              <Input
                id={`var-description-${i}`}
                value={v.description}
                maxLength={300}
                placeholder="The monthly budget in rupees"
                onChange={(e) => set(i, { description: e.target.value })}
              />
            </div>
            {v.type === "choice" && (
              <div className="flex flex-col gap-1.5 sm:col-span-3">
                <Label htmlFor={`var-options-${i}`}>Options, separated by commas</Label>
                <Input
                  id={`var-options-${i}`}
                  // Kept as typed until the next comma, so a trailing space or comma is not lost while typing.
                  value={v.options.join(", ")}
                  placeholder="Basic, Premium"
                  onChange={(e) => set(i, { options: e.target.value.split(",").map((o) => o.trimStart()).filter((o, j, all) => o !== "" || j === all.length - 1) })}
                  onBlur={() => set(i, { options: v.options.map((o) => o.trim()).filter(Boolean) })}
                  aria-invalid={!!error(i, "options")}
                />
                {error(i, "options") && <p className="text-sm text-destructive">{error(i, "options")}</p>}
              </div>
            )}
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={vars.length >= MAX_VARIABLES}
          onClick={() => onChange({ variables: [...vars, { key: "", type: "text", description: "", options: [] }] })}
        >
          <Plus aria-hidden />
          Add a detail to take
        </Button>
      </CardContent>
    </Card>
  );
}
