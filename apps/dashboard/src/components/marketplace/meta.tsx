"use client";

// Phase 18: pieces shared by the marketplace pages: labels, settings inputs and the tool approvals of a permission review.
import { type ConfigField, type ConfigValues, type Pricing, type ToolInfo, type ToolName } from "@workforce/shared";
import { Star } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ApiRequestError } from "@/lib/api";
import { cn } from "@/lib/utils";

const CURRENCY: Record<Pricing["currency"], string> = { usd: "USD", eur: "EUR", gbp: "GBP", inr: "INR" };

export const priceLabel = (p: Pricing) =>
  p.model === "free"
    ? "Free"
    : `${new Intl.NumberFormat(undefined, { style: "currency", currency: CURRENCY[p.currency] }).format(p.amount / 100)}${p.model === "monthly" ? " / month" : " once"}`;

export const installsLabel = (n: number) => `${n} install${n === 1 ? "" : "s"}`;

export function Rating({ rating, count }: { rating: number | null; count: number }) {
  if (rating === null) return <span className="text-sm text-muted-foreground">No ratings yet</span>;
  return (
    <span className="inline-flex items-center gap-1 text-sm">
      <Star className="size-4 fill-warning text-warning" aria-hidden />
      {rating.toFixed(1)} <span className="text-muted-foreground">({count})</span>
    </span>
  );
}

/** The field problems a failed request reported ({ path: "config.clinic_name", message }), or none. */
export const issuesOf = (err: unknown) => (err instanceof ApiRequestError ? err.issues : []);

/** The message to show for a failed request, with the first field issue when there is one. */
export const errorText = (err: unknown) =>
  err instanceof ApiRequestError && err.issues[0] ? `${err.issues[0].path}: ${err.issues[0].message}` : err instanceof Error ? err.message : "Something went wrong. Try again.";

/** Inputs for a version's settings. */
export function ConfigInputs({ fields, values, onChange, errors = {} }: { fields: ConfigField[]; values: ConfigValues; onChange: (next: ConfigValues) => void; errors?: Record<string, string> }) {
  const set = (key: string, value: string | number | boolean) => onChange({ ...values, [key]: value });
  return fields.map((f) => (
    <Field key={f.key} data-invalid={!!errors[f.key]}>
      <FieldLabel htmlFor={`cfg-${f.key}`}>
        {f.label}
        {f.required && <span className="text-destructive">*</span>}
      </FieldLabel>
      {f.type === "boolean" ? (
        <Switch id={`cfg-${f.key}`} checked={values[f.key] === true} onCheckedChange={(on) => set(f.key, on)} />
      ) : f.type === "select" ? (
        <Select value={typeof values[f.key] === "string" ? (values[f.key] as string) : ""} onValueChange={(v) => set(f.key, v)}>
          <SelectTrigger id={`cfg-${f.key}`} className="w-full">
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {f.options.map((o) => (
              <SelectItem key={o} value={o}>
                {o}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <Input
          id={`cfg-${f.key}`}
          aria-invalid={!!errors[f.key]}
          placeholder={f.type === "number" ? "0" : `Enter ${f.label.toLowerCase()}`}
          type={f.type === "number" ? "number" : "text"}
          value={values[f.key] === undefined ? "" : String(values[f.key])}
          onChange={(e) => set(f.key, f.type === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value)}
        />
      )}
      {f.help && <FieldDescription>{f.help}</FieldDescription>}
      <FieldError>{errors[f.key]}</FieldError>
    </Field>
  ));
}

export type Approval = { approved: boolean; config: Record<string, unknown> };

/** One row per tool a version asks for: what it allows, the installer's own settings for it, and an explicit approval. */
export function ToolApprovals({
  tools,
  catalog,
  value,
  onChange,
  errors = {},
}: {
  tools: ToolName[];
  catalog: ToolInfo[] | undefined;
  value: Partial<Record<ToolName, Approval>>;
  onChange: (next: Partial<Record<ToolName, Approval>>) => void;
  /** Problems with a tool's settings, by tool. */
  errors?: Partial<Record<ToolName, string>>;
}) {
  const set = (name: ToolName, patch: Partial<Approval>) => {
    const current = value[name] ?? { approved: false, config: {} };
    onChange({ ...value, [name]: { ...current, ...patch, config: { ...current.config, ...patch.config } } });
  };
  return tools.map((name) => {
    const info = catalog?.find((t) => t.name === name);
    const a = value[name] ?? { approved: false, config: {} };
    return (
      <Item key={name} variant="outline" className={cn("flex-col items-stretch", a.approved && "border-primary")}>
        <ItemContent>
          <ItemTitle className="items-center">
            <Checkbox id={`tool-${name}`} checked={a.approved} onCheckedChange={(on) => set(name, { approved: on === true })} />
            <label htmlFor={`tool-${name}`}>Allow {info?.title ?? name}</label>
          </ItemTitle>
          <ItemDescription className="line-clamp-none pl-6">
            {info?.description} Grants: {info?.permissions.join(", ") ?? name}.
          </ItemDescription>
        </ItemContent>
        {name === "http_request" && (
          <Field data-invalid={!!errors[name]}>
            <FieldLabel htmlFor="tool-http-hosts">Hosts it may call (you choose; the publisher cannot)</FieldLabel>
            <Input
              id="tool-http-hosts"
              aria-invalid={!!errors[name]}
              placeholder="api.example.com, crm.example.com"
              value={((a.config.allowedHosts as string[] | undefined) ?? []).join(", ")}
              onChange={(e) => set(name, { config: { allowedHosts: e.target.value.split(",").map((h) => h.trim()).filter(Boolean) } })}
            />
            <FieldError>{errors[name]}</FieldError>
          </Field>
        )}
        {name === "send_webhook" && (
          <Field data-invalid={!!errors[name]}>
            <FieldLabel htmlFor="tool-webhook-url">Webhook URL (yours)</FieldLabel>
            <Input id="tool-webhook-url" aria-invalid={!!errors[name]} placeholder="https://hooks.example.com/..." value={(a.config.url as string | undefined) ?? ""} onChange={(e) => set(name, { config: { url: e.target.value } })} />
            <FieldError>{errors[name]}</FieldError>
          </Field>
        )}
      </Item>
    );
  });
}

/** The approvals as the API wants them, or null while any tool is still unapproved. */
export const approvedTools = (tools: ToolName[], value: Partial<Record<ToolName, Approval>>) =>
  tools.every((t) => value[t]?.approved) ? tools.map((name) => ({ name, config: value[name]!.config })) : null;

/**
 * Splits an install or upgrade failure by field: settings by key, tools by name (`approvedTools.<i>` is the i-th of `tools`
 * as sent), and the rest as one message.
 */
export function installErrors(err: unknown, tools: ToolName[]) {
  const config: Record<string, string> = {};
  const toolErrors: Partial<Record<ToolName, string>> = {};
  const other: string[] = [];
  for (const { path, message } of issuesOf(err)) {
    const c = /^config\.(\w+)/.exec(path);
    const t = /^approvedTools\.(\d+)/.exec(path);
    if (c) config[c[1]!] ??= message;
    else if (t && tools[Number(t[1])]) toolErrors[tools[Number(t[1])]!] ??= message;
    else other.push(path ? `${path}: ${message}` : message);
  }
  const general = other.length ? other.join("; ") : Object.keys(config).length || Object.keys(toolErrors).length ? "Fix the highlighted fields." : errorText(err);
  return { config, tools: toolErrors, general };
}
