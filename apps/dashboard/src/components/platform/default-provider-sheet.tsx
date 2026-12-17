"use client";

// Saves one of the platform's own providers: the catalog's fields, what it costs, a test, and the owner's code to save.
import type { DefaultProviderTest, ModelInfo, PlatformDefaultProvider, ProviderField } from "@workforce/shared";
import { PLATFORM_CATALOG } from "@workforce/shared";
import { CircleAlert, CircleCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { CodeInput } from "@/components/platform/auth-parts";
import { customServer, CustomServerWarning } from "@/components/platform/custom-server-warning";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ApiRequestError, useApi } from "@/lib/api";

const TITLES: Record<PlatformDefaultProvider["type"], string> = {
  llm: "language model",
  stt: "speech to text",
  tts: "text to speech",
  telephony: "phone calls",
  messaging: "WhatsApp",
  email: "email",
  search: "web search",
  storage: "file storage",
  embedding: "knowledge search",
};
const INTRO: Partial<Record<PlatformDefaultProvider["type"], string>> = {
  telephony: "New phone numbers use the default account. Numbers already added stay on the account they are on.",
  messaging: "New WhatsApp numbers start with the default account. Numbers already added stay on the account they are on.",
  email: "Sends your customers' emails and the app's own: sign-in, invitations, alerts. The test sends you one.",
  storage: "New files and call recordings of customers without their own storage go here. Files already stored stay where they are.",
  embedding: "Finds the right parts of customers' documents. Before it becomes the default every document is converted, at your cost, and searches keep using the current model until that is done.",
};
/** What the price is per. Phone calls and WhatsApp are priced under Prices. */
const COST: Partial<Record<PlatformDefaultProvider["type"], string>> = {
  stt: "per minute",
  tts: "per 1,000 characters",
  email: "per email",
  search: "per search",
  storage: "per GB for a month",
  embedding: "per million tokens",
};

/** The provider to save, and the saved account when one is being changed. */
export type ProviderToSave = { type: PlatformDefaultProvider["type"]; providerId: string; account: PlatformDefaultProvider | null };
export const platformMeta = (type: PlatformDefaultProvider["type"], id: string | null) => PLATFORM_CATALOG.find((m) => m.type === type && m.id === id);

/** `accounts`: what is saved for this type, the default included. */
export function DefaultProviderSheet({ provider, accounts, onClose, onSaved }: { provider: ProviderToSave | null; accounts: PlatformDefaultProvider[]; onClose: () => void; onSaved: () => void }) {
  return (
    <Sheet open={provider !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        {provider && (
          <>
            <SheetHeader className="pr-12">
              <SheetTitle>
                {platformMeta(provider.type, provider.providerId)?.name} for {TITLES[provider.type]}
              </SheetTitle>
              <SheetDescription>{INTRO[provider.type] ?? "Every customer without their own uses the default."} The key is sealed on the server and never shown again.</SheetDescription>
            </SheetHeader>
            <div className="px-4 pb-6">
              <ProviderForm key={provider.account?.id ?? `${provider.type}/${provider.providerId}`} provider={provider} accounts={accounts} onSaved={onSaved} />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

const textOf = (v: unknown) => (v === undefined || v === null ? "" : String(v));

function ProviderForm({ provider, accounts, onSaved }: { provider: ProviderToSave; accounts: PlatformDefaultProvider[]; onSaved: () => void }) {
  const api = useApi();
  const { type, providerId, account: saved } = provider;
  const meta = platformMeta(type, providerId)!;
  // Editing the default keeps it the default.
  const asks = !saved?.isDefault;
  const [asDefault, setAsDefault] = useState(!accounts.some((a) => a.isDefault));

  const savedModel = ((saved?.configuration.models as ModelInfo[] | undefined) ?? []).find((m) => m.id === saved?.configuration.defaultModel);
  const [config, setConfig] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(saved?.configuration ?? {}).filter(([k]) => k !== "models").map(([k, v]) => [k, textOf(v)])));
  // Only the default gets everyone's data. Another address has to be accepted again.
  const server = !asks || asDefault ? customServer(type, providerId, config) : null;
  const [trusted, setTrusted] = useState<string | null>(null);
  const blocked = server !== null && trusted !== server;
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [input, setInput] = useState(textOf(savedModel?.inputPricePerM));
  const [output, setOutput] = useState(textOf(savedModel?.outputPricePerM));
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const body = () => {
    const configuration: Record<string, unknown> = {};
    for (const f of meta.configFields) {
      const v = config[f.key]?.trim() || (f.kind === "select" && f.default !== undefined ? String(f.default) : "");
      if (f.kind !== "models" && v) configuration[f.key] = f.kind === "number" ? Number(v) : v;
    }
    if (type === "llm") {
      if (input.trim() && output.trim())
        configuration.models = [{ id: config.defaultModel?.trim() ?? "", contextTokens: savedModel?.contextTokens ?? null, inputPricePerM: Number(input), outputPricePerM: Number(output), tools: savedModel?.tools ?? true }];
    } else if (config.costPerUnit?.trim()) configuration.costPerUnit = Number(config.costPerUnit);
    return { providerId, credentials: Object.fromEntries(Object.entries(secrets).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()])), configuration };
  };

  const run = async (kind: "test" | "save") => {
    setBusy(kind);
    setErrors({});
    setResult(null);
    try {
      if (kind === "test") {
        const t = await api<DefaultProviderTest>(`/platform/defaults/providers/${type}/test`, { method: "POST", body: body(), toast: false });
        setResult(t.ok ? { ok: true, text: `It answered in ${(t.latencyMs / 1000).toFixed(1)} seconds.${type === "email" ? " A test email is on its way to you." : ""} Enter your code to save.` } : { ok: false, text: t.error ?? "The provider did not accept this." });
      } else {
        await api(`/platform/defaults/providers/${type}`, { method: "PUT", body: { ...body(), asDefault: !asks || asDefault, code }, toast: { loading: "Testing, then saving…", success: `${meta.name} saved` } });
        onSaved();
      }
    } catch (err) {
      const issues = err instanceof ApiRequestError ? err.issues : [];
      setErrors(Object.fromEntries(issues.map((i) => [i.path, i.message])));
      setResult({ ok: false, text: issues.length > 0 ? "Check the highlighted fields." : err instanceof Error ? err.message : "Something went wrong. Try again." });
    } finally {
      setCode("");
      setBusy(null);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (code.length === 6 && !blocked) void run("save");
  };

  const configField = (f: ProviderField) => {
    const path = `configuration.${f.key}`;
    const id = `default-${f.key}`;
    const isModel = f.key === "defaultModel";
    return (
      <Field key={f.key} data-invalid={errors[path] ? true : undefined}>
        <FieldLabel htmlFor={id}>
          {isModel ? "Model" : f.label}
          {!f.required && !isModel && <span className="font-normal text-muted-foreground">(optional)</span>}
        </FieldLabel>
        {f.kind === "select" ? (
          <Select value={config[f.key] || textOf(f.default)} onValueChange={(v) => setConfig((c) => ({ ...c, [f.key]: v }))}>
            <SelectTrigger id={id} className="w-full">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {(f.options ?? []).map((o) => (
                <SelectItem key={o} value={o}>
                  {o}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            id={id}
            value={config[f.key] ?? ""}
            onChange={(e) => setConfig((c) => ({ ...c, [f.key]: e.target.value }))}
            placeholder={f.placeholder ?? (f.default !== undefined ? String(f.default) : isModel ? meta.models[0] : undefined)}
            autoComplete="off"
            aria-invalid={errors[path] !== undefined}
          />
        )}
        {errors[path] ? <FieldError>{errors[path]}</FieldError> : !isModel && f.help && <FieldDescription>{f.help}</FieldDescription>}
      </Field>
    );
  };

  const listed = type === "stt" ? meta.pricePerMinuteUsd : undefined;
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-6">
      <FieldGroup className="gap-4">
        {meta.credentialFields.map((f) => {
          const path = `credentials.${f.key}`;
          const hint = saved?.hints[f.key];
          return (
            <Field key={f.key} data-invalid={errors[path] ? true : undefined}>
              <FieldLabel htmlFor={`default-${f.key}`}>{f.label}</FieldLabel>
              <Input
                id={`default-${f.key}`}
                type="password"
                value={secrets[f.key] ?? ""}
                onChange={(e) => setSecrets((s) => ({ ...s, [f.key]: e.target.value }))}
                placeholder={hint ? `Keep the one ending in ${hint.replace("…", "")}` : undefined}
                autoComplete="new-password"
                spellCheck={false}
                aria-invalid={errors[path] !== undefined}
              />
              {errors[path] ? <FieldError>{errors[path]}</FieldError> : f.help && <FieldDescription>{f.help}</FieldDescription>}
            </Field>
          );
        })}
        {meta.configFields.filter((f) => f.kind !== "models").map(configField)}
        {type === "llm" ? (
          providerId === "openrouter" ? (
            <FieldDescription>OpenRouter reports what each answer cost, so no price is needed.</FieldDescription>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-4">
                <Field data-invalid={errors["configuration.models"] ? true : undefined}>
                  <FieldLabel htmlFor="default-in">Input, $ per million tokens</FieldLabel>
                  <Input id="default-in" inputMode="decimal" value={input} onChange={(e) => setInput(e.target.value)} />
                </Field>
                <Field data-invalid={errors["configuration.models"] ? true : undefined}>
                  <FieldLabel htmlFor="default-out">Output, $ per million tokens</FieldLabel>
                  <Input id="default-out" inputMode="decimal" value={output} onChange={(e) => setOutput(e.target.value)} />
                </Field>
              </div>
              {errors["configuration.models"] ? (
                <FieldError>{errors["configuration.models"]}</FieldError>
              ) : (
                <FieldDescription>{providerId === "anthropic" ? "Leave both empty to use the built-in prices of current Claude models." : "From the provider's pricing page. Customers pay this plus your markup."}</FieldDescription>
              )}
            </div>
          )
        ) : COST[type] === undefined ? (
          <FieldDescription>{type === "telephony" ? "Calls are charged at the price per minute under Prices, whichever account carries them." : "Templates are charged at Meta's price for the country, or the price under Prices."}</FieldDescription>
        ) : (
          <Field data-invalid={errors["configuration.costPerUnit"] ? true : undefined}>
            <FieldLabel htmlFor="default-cost">What it costs you, $ {COST[type]}</FieldLabel>
            <Input id="default-cost" inputMode="decimal" value={config.costPerUnit ?? ""} onChange={(e) => setConfig((c) => ({ ...c, costPerUnit: e.target.value }))} placeholder={listed ? `Public price: ${listed}` : undefined} />
            {errors["configuration.costPerUnit"] ? <FieldError>{errors["configuration.costPerUnit"]}</FieldError> : <FieldDescription>From the provider&apos;s pricing page. Customers pay this plus your markup.</FieldDescription>}
          </Field>
        )}
        {meta.notes && type !== "storage" && <FieldDescription>{meta.notes}</FieldDescription>}
        {asks && (
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="default-use">Make it the default</FieldLabel>
              <FieldDescription>Off: it is only saved, and you can switch to it later.</FieldDescription>
            </FieldContent>
            <Switch id="default-use" checked={asDefault} onCheckedChange={setAsDefault} />
          </Field>
        )}
      </FieldGroup>

      {result && (
        <Alert variant={result.ok ? "default" : "destructive"} role="status">
          {result.ok ? <CircleCheck className="text-success" aria-hidden /> : <CircleAlert aria-hidden />}
          <AlertTitle>{result.ok ? "It works" : "Not saved"}</AlertTitle>
          <AlertDescription className="min-w-0 wrap-anywhere">{result.text}</AlertDescription>
        </Alert>
      )}

      <Button type="button" variant="outline" className="self-start" onClick={() => void run("test")} disabled={busy !== null}>
        {busy === "test" && <Spinner />} Test
      </Button>

      {server && <CustomServerWarning type={type} server={server} accepted={!blocked} onAccept={(ok) => setTrusted(ok ? server : null)} />}

      <Field>
        <FieldLabel htmlFor="default-code">Code from your authenticator app</FieldLabel>
        <CodeInput id="default-code" value={code} onChange={setCode} disabled={busy !== null || blocked} />
        <FieldDescription>Needed to save. It is tested once more first, and saved only if it works.</FieldDescription>
      </Field>
      <Button type="submit" className="self-start" disabled={busy !== null || blocked || code.length !== 6}>
        {busy === "save" && <Spinner />} {asks && !asDefault ? "Save" : "Save as default"}
      </Button>
    </form>
  );
}
