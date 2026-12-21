"use client";

// What owners control for the whole app: the platform's own provider of each type, prices and markup, sign-ups
// and the AI pause. Every change asks an owner for a fresh authenticator code. Staff see only which providers are in use.
import type { PlatformControls, PlatformDefaultProvider, PlatformDefaults, PlatformPrices } from "@workforce/shared";
import { PLATFORM_CATALOG, platformTaxSchema, type PlatformTax } from "@workforce/shared";
import { Skeleton as Skullet } from "skullet/react";
import { errorsOf, PartyFields, type Party } from "@/components/billing/wallet";
import { AudioLines, BookOpen, Brain, ChevronDown, CircleAlert, Folder, Globe, Mail, MessageCircle, Mic, Pencil, Phone, Plus, RotateCcw, Trash2, type LucideIcon } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { RelativeTime } from "@/components/customers/meta";
import { CopyBlock } from "@/components/employees/employee-channels";
import { usePlatformAccess } from "@/components/platform/access";
import { CodeInput } from "@/components/platform/auth-parts";
import { customServer, CustomServerWarning } from "@/components/platform/custom-server-warning";
import { DefaultProviderSheet, platformMeta, type ProviderToSave } from "@/components/platform/default-provider-sheet";
import { ErrorState, PageHeader } from "@/components/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ApiRequestError, useApi, useApiQuery } from "@/lib/api";

const PATH = "/platform/defaults";

/** A change waiting for the owner's authenticator code. `send` resolves once it is saved. */
type Pending = { title: string; description: string; confirmLabel: string; /** A typed-in server that would get customers' data. */ server?: { type: PlatformDefaultProvider["type"]; name: string }; send: (code: string) => Promise<unknown> };

/** `none`: what happens while nothing is set. `uses`: what stays with an account. */
const TYPES: Record<PlatformDefaultProvider["type"], { title: string; description: string; icon: LucideIcon; none?: string; uses?: string }> = {
  llm: { title: "Language model", description: "Thinks and writes the answers", icon: Brain },
  stt: { title: "Speech to text", description: "Understands callers and voice notes", icon: Mic },
  tts: { title: "Text to speech", description: "The voice on calls", icon: AudioLines },
  telephony: { title: "Phone calls", description: "Carries calls and text messages", icon: Phone, uses: "phone number" },
  messaging: { title: "WhatsApp", description: "Carries WhatsApp messages", icon: MessageCircle, uses: "WhatsApp number" },
  email: { title: "Email", description: "Customers' emails, and the app's own", icon: Mail, none: "Emails are written but not sent, sign-in emails included.", uses: "receiving address" },
  search: { title: "Web search", description: "Lets employees look things up", icon: Globe },
  storage: { title: "File storage", description: "Documents and call recordings", icon: Folder, none: "Files are kept in the database.", uses: "file" },
  embedding: { title: "Knowledge search", description: "Finds answers in customers' documents", icon: BookOpen },
};
const nameOf = (p: PlatformDefaultProvider) => platformMeta(p.type, p.providerId)?.name ?? p.providerId;
const inUseName = (p: PlatformDefaultProvider) => nameOf(p) ?? (p.type === "storage" ? "Database" : "None");
const usesOf = (p: PlatformDefaultProvider) => `${p.inUse} ${TYPES[p.type].uses}${p.inUse === 1 ? "" : p.type === "email" ? "es" : "s"} on it`;
/** What switching does, and what it does to the cost. */
const SWITCHING: Partial<Record<PlatformDefaultProvider["type"], string>> = {
  telephony: "New phone numbers use it. Numbers already added stay where they are. Calls cost customers the price per minute under Prices, so check it still covers this provider.",
  messaging: "New WhatsApp numbers start with it. Numbers already added stay where they are.",
  storage: "New files go there. Files already stored stay where they are.",
  embedding: "Every document it has not read yet is converted first, at your cost. Searches keep using the current model until that is done.",
};

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE: PlatformDefaults = {
  canStoreKeys: true,
  providers: (Object.keys(TYPES) as PlatformDefaultProvider["type"][]).map((type) => ({
    id: null,
    isDefault: true,
    type,
    source: "env",
    providerId: "Sample provider",
    model: null,
    configuration: {},
    hints: {},
    updatedAt: null,
    updatedBy: null,
    problem: null,
    inUse: 0,
    webhookUrls: null,
    preparing: null,
  })),
  others: [],
  prices: {
    markup: 0.2,
    sttPerMinute: 0.01,
    ttsPer1kChars: 0.01,
    callPerMinute: 0.01,
    webCallPerMinute: 0.01,
    bridgePerMinute: 0.01,
    emailPerSend: 0.01,
    smsPerSend: 0.01,
    whatsappTemplatePerSend: 0.01,
    ownCallPerMinute: 0.01,
    ownMessage: 0.01,
    toolCall: 0.01,
    workflowRun: 0.01,
    whatsappCarrierPerMessage: 0.01,
    databaseGbMonth: 0.01,
    usdToInr: 88,
    source: "env",
  },
  controls: { signupsOpen: true, aiPaused: false },
  tax: null,
};

export function PlatformSettings() {
  const api = useApi();
  const { data, error, reload } = useApiQuery<PlatformDefaults>(PATH);
  const { owner } = usePlatformAccess();
  const [pending, setPending] = useState<Pending | null>(null);
  const [editing, setEditing] = useState<ProviderToSave | null>(null);
  // A new knowledge search model takes over by itself once the documents are ready.
  const preparing = data?.others.some((o) => o.preparing) ?? false;
  useEffect(() => {
    if (!preparing) return;
    const timer = setInterval(reload, 10_000);
    return () => clearInterval(timer);
  }, [preparing, reload]);
  const askRemove = (p: PlatformDefaultProvider) =>
    setPending({
      title: p.preparing ? `Stop switching to ${nameOf(p)}?` : `Remove ${nameOf(p)} from ${TYPES[p.type].title.toLowerCase()}?`,
      description: p.preparing
        ? "The current model stays. This one is kept, so you can switch to it later."
        : !p.isDefault
          ? "Its key is deleted."
          : p.type === "storage"
            ? "New files are kept in the database again. Files already stored there stay readable."
            : "Its key is deleted. What the server's .env names is used from now on, or nothing when .env names none.",
      confirmLabel: p.preparing ? "Stop switching" : "Remove",
      send: (code) => api(`${PATH}/providers/${p.type}`, { method: "DELETE", body: { code, ...(p.id && { id: p.id }) }, toast: p.preparing ? "Stopped" : "Removed" }),
    });
  // Saving it again as it is, as the default: tested first, with the key already stored.
  const askDefault = (p: PlatformDefaultProvider) => {
    const server = customServer(p.type, p.providerId, p.configuration);
    setPending({
      ...(server && { server: { type: p.type, name: server } }),
      title: `Make ${nameOf(p)} the default for ${TYPES[p.type].title.toLowerCase()}?`,
      description: `${SWITCHING[p.type] ?? "Every customer without their own uses it at once, and new use is charged at its cost plus your markup."} It is tested first, and nothing changes if the test fails.`,
      confirmLabel: "Make default",
      send: (code) => api(`${PATH}/providers/${p.type}`, { method: "PUT", body: { providerId: p.providerId, configuration: p.configuration, asDefault: true, code }, toast: p.type === "embedding" ? "Preparing the documents" : `${nameOf(p)} is the default` }),
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="App settings" description={owner ? "Providers, prices, and switches for the whole app. Changes apply at once, with no restart." : "The providers the app uses for customers who have not connected their own."} />
      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : (
        <Skullet data={data} sample={SAMPLE} id="platform-settings" label="Loading the settings">
          {(data) =>
            !owner || !data.prices || !data.controls ? (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {data.providers.map((p) => (
                  <DefaultCard key={p.type} provider={p} />
                ))}
              </div>
            ) : (
              <div className="flex flex-col gap-6">
                {data.controls.aiPaused && (
                  <Alert variant="destructive">
                    <CircleAlert aria-hidden />
                    <AlertTitle>AI answers are paused for every customer</AlertTitle>
                    <AlertDescription>No employee replies and no new call, broadcast or tool starts.</AlertDescription>
                  </Alert>
                )}
                {!data.canStoreKeys && (
                  <Alert variant="destructive">
                    <CircleAlert aria-hidden />
                    <AlertTitle>Keys cannot be stored</AlertTitle>
                    <AlertDescription>The server has no AI_CREDENTIALS_KEY, the secret it seals keys with. Add it to the server&apos;s environment and restart the API.</AlertDescription>
                  </Alert>
                )}

                <section aria-labelledby="providers" className="flex flex-col gap-3">
                  <h2 id="providers" className="text-base font-semibold">
                    Providers
                  </h2>
                  <Tabs defaultValue="llm" className="gap-4">
                    <TabsList className="h-auto! w-full flex-wrap justify-start">
                      {data.providers.map(({ type }) => {
                        const { title, icon: Icon } = TYPES[type];
                        return (
                          <TabsTrigger key={type} value={type} className="h-8 flex-none">
                            <Icon aria-hidden /> {title}
                          </TabsTrigger>
                        );
                      })}
                    </TabsList>
                    {data.providers.map((p) => (
                      <TabsContent key={p.type} value={p.type}>
                        <ProvidersOf current={p} others={data.others.filter((o) => o.type === p.type)} editable={data.canStoreKeys} onEdit={setEditing} onRemove={askRemove} onDefault={askDefault} />
                      </TabsContent>
                    ))}
                  </Tabs>
                </section>

                {/* Remounted after a save, so the fields show what was stored. */}
                <Prices key={`prices-${JSON.stringify(data.prices)}`} prices={data.prices} ownCost={new Set(data.providers.filter((p) => p.source === "saved").map((p) => p.type))} onSubmit={setPending} />
                <Gst key={`tax-${JSON.stringify(data.tax)}`} tax={data.tax} onSubmit={setPending} />
                <Controls key={`controls-${JSON.stringify(data.controls)}`} controls={data.controls} onSubmit={setPending} />
              </div>
            )
          }
        </Skullet>
      )}
      <CodeDialog
        pending={pending}
        onClose={() => setPending(null)}
        onDone={() => {
          setPending(null);
          reload();
        }}
      />
      <DefaultProviderSheet
        provider={editing}
        accounts={data && editing ? [...data.providers, ...data.others].filter((p) => p.type === editing.type && p.source === "saved") : []}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          reload();
        }}
      />
    </div>
  );
}

/** What serves each type now, for staff: nothing to press. */
function DefaultCard({ provider: p }: { provider: PlatformDefaultProvider }) {
  const { title, description, icon: Icon } = TYPES[p.type];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icon className="size-4 text-muted-foreground" aria-hidden /> {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        <span className="text-lg font-semibold">{inUseName(p)}</span>
        {p.model && <span className="font-mono text-sm break-all text-muted-foreground">{p.model}</span>}
      </CardContent>
    </Card>
  );
}

/** Buckets and models: several accounts of one provider make sense. */
const SEVERAL_EACH = new Set<PlatformDefaultProvider["type"]>(["storage", "embedding"]);

/** Every provider of a type: the saved ones with their actions, then the rest to set up. */
function ProvidersOf({
  current,
  others,
  editable,
  onEdit,
  onRemove,
  onDefault,
}: {
  /** The default, saved or from .env. */
  current: PlatformDefaultProvider;
  others: PlatformDefaultProvider[];
  editable: boolean;
  onEdit: (p: ProviderToSave) => void;
  onRemove: (p: PlatformDefaultProvider) => void;
  onDefault: (p: PlatformDefaultProvider) => void;
}) {
  const { type } = current;
  const { description, none } = TYPES[type];
  const saved = [...(current.source === "saved" ? [current] : []), ...others];
  const rest = PLATFORM_CATALOG.filter((m) => m.type === type && (SEVERAL_EACH.has(type) || !saved.some((s) => s.providerId === m.id)));
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">{description}. The default is used by every customer who has not connected their own.</p>
      {current.source !== "saved" && (
        <Alert>
          <CircleAlert aria-hidden />
          <AlertTitle>{current.source === "env" ? `In use: ${inUseName(current)}${current.model ? ` (${current.model})` : ""}, from the server's .env` : type === "storage" ? "In use: the database" : "No default yet"}</AlertTitle>
          <AlertDescription>{current.source === "env" ? "It serves until you make a saved provider the default." : (none ?? "Customers without their own provider cannot use this.")}</AlertDescription>
        </Alert>
      )}
      {saved.length > 0 && (
        <section className="flex flex-col gap-3" aria-label="Saved providers">
          <h3 className="text-sm font-medium">Saved</h3>
          {saved.map((a) => (
            <SavedProvider key={a.id} account={a} editable={editable} onEdit={() => onEdit({ type, providerId: a.providerId!, account: a })} onRemove={() => onRemove(a)} onDefault={() => onDefault(a)} />
          ))}
        </section>
      )}
      {rest.length > 0 && (
        <section className="flex flex-col gap-3" aria-label="Add a provider">
          <h3 className="text-sm font-medium">Add a provider</h3>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {rest.map((m) => (
              <Item key={m.id} variant="outline" size="sm">
                <ItemContent>
                  <ItemTitle>{m.name}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Button variant="outline" size="sm" disabled={!editable} aria-label={`Set up ${m.name}`} onClick={() => onEdit({ type, providerId: m.id, account: null })}>
                    <Plus aria-hidden /> Set up
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function SavedProvider({ account: a, editable, onEdit, onRemove, onDefault }: { account: PlatformDefaultProvider; editable: boolean; onEdit: () => void; onRemove: () => void; onDefault: () => void }) {
  const name = nameOf(a);
  const key = Object.values(a.hints)[0];
  // A model, or the bucket: what tells two of one provider apart.
  const what = a.model ?? ([a.configuration.bucket, a.configuration.container].find((v) => typeof v === "string") as string | undefined);
  return (
    <Item variant="outline">
      <ItemContent>
        <ItemTitle>
          {name} {a.isDefault && <Badge>Default</Badge>}
        </ItemTitle>
        {what && <ItemDescription className="font-mono break-all">{what}</ItemDescription>}
        <ItemDescription>
          {key && `Key ends in ${key.replace("…", "")} · `}
          Changed {a.updatedAt && <RelativeTime iso={a.updatedAt} />}
          {a.updatedBy && ` by ${a.updatedBy}`}
          {a.inUse > 0 && ` · ${usesOf(a)}`}
        </ItemDescription>
        {a.preparing && (
          <>
            <ItemDescription>
              Becomes the default when every document is ready: {a.preparing.done.toLocaleString()} of {a.preparing.total.toLocaleString()} parts done
            </ItemDescription>
            <Progress value={a.preparing.total > 0 ? (a.preparing.done / a.preparing.total) * 100 : 100} aria-label="Documents ready" />
            {a.preparing.error && <ItemDescription className="text-destructive">{a.preparing.error} Tried again every minute.</ItemDescription>}
          </>
        )}
        {a.problem && (
          <ItemDescription className="text-destructive">
            {a.problem} {a.isDefault && "Until then .env is used."}
          </ItemDescription>
        )}
        <Addresses provider={a} />
      </ItemContent>
      {editable && (
        <ItemActions className="flex-wrap">
          {!a.isDefault && !a.preparing && (
            <Button size="sm" aria-label={`Make ${name} the default`} onClick={onDefault}>
              Make default
            </Button>
          )}
          {!a.preparing && (
            <Button variant="outline" size="sm" aria-label={`Change ${name}`} onClick={onEdit}>
              <Pencil aria-hidden /> Change
            </Button>
          )}
          <Button variant="ghost" size="sm" aria-label={`${a.preparing ? "Cancel the switch to" : "Remove"} ${name}`} onClick={onRemove}>
            {a.preparing ? (
              "Cancel"
            ) : (
              <>
                <Trash2 aria-hidden /> Remove
              </>
            )}
          </Button>
        </ItemActions>
      )}
    </Item>
  );
}

const ADDRESS_LABELS: Record<string, string> = { voice: "Incoming calls URL", status: "Call status URL", stream: "Voicebot stream URL", webhook: "Webhook URL" };

/** What to enter in the provider's console. */
function Addresses({ provider: p }: { provider: PlatformDefaultProvider }) {
  if (!p.webhookUrls) return null;
  return (
    <Collapsible className="mt-2">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="-ml-2">
          <ChevronDown aria-hidden /> Addresses for {nameOf(p)}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-3 pt-2">
        {Object.entries(p.webhookUrls).map(([k, v]) => (
          <CopyBlock key={k} label={ADDRESS_LABELS[k] ?? k} value={v} />
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}

const PRICE_FIELDS: { key: Exclude<keyof PlatformPrices, "markup">; label: string; help?: string }[] = [
  { key: "callPerMinute", label: "Phone call, per minute" },
  { key: "webCallPerMinute", label: "Browser call, per minute" },
  { key: "bridgePerMinute", label: "Call between people, per minute", help: "Empty: same as a phone call" },
  { key: "sttPerMinute", label: "Speech to text, per minute", help: "Only while it comes from .env" },
  { key: "ttsPer1kChars", label: "Text to speech, per 1,000 characters", help: "Only while it comes from .env" },
  { key: "smsPerSend", label: "Text message" },
  { key: "emailPerSend", label: "Email", help: "Only while it comes from .env" },
  { key: "whatsappTemplatePerSend", label: "WhatsApp template", help: "Empty: Meta's price for the country" },
  { key: "ownCallPerMinute", label: "Fee: call on their own phone account, per minute", help: "Charged as it is, without the markup" },
  { key: "ownMessage", label: "Fee: reply with their own AI key", help: "Charged as it is, without the markup" },
  { key: "toolCall", label: "Fee: tool used by an employee", help: "Charged as it is, when the tool worked" },
  { key: "workflowRun", label: "Fee: workflow run", help: "Charged as it is, without the markup" },
  { key: "whatsappCarrierPerMessage", label: "WhatsApp message through Twilio or Telnyx", help: "Their own fee, for messages in and out" },
  { key: "databaseGbMonth", label: "Files in the database, per GB a month", help: "Only while no storage is saved above" },
  { key: "usdToInr", label: "Rupees for $1", help: "What the wallet pays for a dollar of usage. Keep it at or above the bank's rate" },
];
/** Empty is a fine answer for these; for the others it means customers are not charged. */
const MAY_BE_EMPTY = new Set(["bridgePerMinute", "whatsappTemplatePerSend"]);
/** Priced with the provider itself once one is saved above. */
const PRICED_BY: Record<string, PlatformDefaultProvider["type"]> = { sttPerMinute: "stt", ttsPer1kChars: "tts", emailPerSend: "email" };
const FREE = (v: string) => v.trim() === "" || Number(v) === 0;

/** `ownCost`: types whose saved provider carries its own price. */
function Prices({ prices, ownCost, onSubmit }: { prices: NonNullable<PlatformDefaults["prices"]>; ownCost: Set<PlatformDefaultProvider["type"]>; onSubmit: (p: Pending) => void }) {
  const api = useApi();
  const [markup, setMarkup] = useState(String(Math.round(prices.markup * 10_000) / 100));
  const [values, setValues] = useState(() => Object.fromEntries(PRICE_FIELDS.map(({ key }) => [key, prices[key]?.toString() ?? ""])) as Record<(typeof PRICE_FIELDS)[number]["key"], string>);
  const bad = (v: string) => v.trim() !== "" && !(Number(v) >= 0 && Number(v) <= 1000);
  const noRate = !(Number(values.usdToInr) >= 1);
  const valid = !noRate && markup.trim() !== "" && Number(markup) >= 0 && Number(markup) <= 2000 && !Object.values(values).some(bad);
  const free = PRICE_FIELDS.filter(({ key }) => !MAY_BE_EMPTY.has(key) && !(PRICED_BY[key] && ownCost.has(PRICED_BY[key])) && FREE(values[key]));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    const num = (v: string) => (v.trim() === "" ? null : Number(v));
    const next: PlatformPrices = { ...(Object.fromEntries(PRICE_FIELDS.map(({ key }) => [key, num(values[key])])) as Omit<PlatformPrices, "markup">), webCallPerMinute: num(values.webCallPerMinute) ?? 0, ownCallPerMinute: num(values.ownCallPerMinute) ?? 0, ownMessage: num(values.ownMessage) ?? 0, toolCall: num(values.toolCall) ?? 0, workflowRun: num(values.workflowRun) ?? 0, whatsappCarrierPerMessage: num(values.whatsappCarrierPerMessage) ?? 0, databaseGbMonth: num(values.databaseGbMonth) ?? 0, usdToInr: Number(values.usdToInr), markup: Number(markup) / 100 };
    onSubmit({
      title: "Change prices?",
      description: "New usage is charged at these prices from now on. Usage already recorded keeps its price.",
      confirmLabel: "Save prices",
      send: (code) => api(`${PATH}/prices`, { method: "PUT", body: { prices: next, code }, toast: "Prices saved" }),
    });
  };

  return (
    <Card>
      <form onSubmit={submit} className="flex flex-col gap-6">
        <CardHeader>
          <CardTitle>Prices</CardTitle>
          <CardDescription>What each thing costs you, in US dollars. Customers pay this plus the markup.</CardDescription>
          <CardAction>
            <Badge variant="secondary">{prices.source === "saved" ? "Set here" : "From .env"}</Badge>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <Field data-invalid={markup.trim() === "" || bad(markup) ? true : undefined}>
              <FieldLabel htmlFor="price-markup">Markup, %</FieldLabel>
              <Input id="price-markup" inputMode="decimal" value={markup} onChange={(e) => setMarkup(e.target.value)} />
              <FieldDescription>Your profit on top of every cost. 20 turns $1 into $1.20.</FieldDescription>
            </Field>
            {PRICE_FIELDS.map(({ key, label, help }) => (
              <Field key={key} data-invalid={bad(values[key]) || (key === "usdToInr" && noRate) || undefined}>
                <FieldLabel htmlFor={`price-${key}`}>{label}</FieldLabel>
                <Input id={`price-${key}`} inputMode="decimal" placeholder="Not set" value={values[key]} onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} aria-invalid={bad(values[key]) || (key === "usdToInr" && noRate)} />
                {bad(values[key]) || (key === "usdToInr" && noRate) ? <FieldError>Enter a number from {key === "usdToInr" ? 1 : 0} to 1000</FieldError> : help && <FieldDescription>{help}</FieldDescription>}
              </Field>
            ))}
          </div>
          {free.length > 0 && (
            <Alert>
              <CircleAlert aria-hidden />
              <AlertTitle>Customers use these free</AlertTitle>
              <AlertDescription>{free.map((f) => f.label).join(" · ")}. Enter a price to charge for them.</AlertDescription>
            </Alert>
          )}
        </CardContent>
        <CardFooter className="gap-2">
          <Button type="submit" disabled={!valid}>
            Save prices
          </Button>
          {prices.source === "saved" && (
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                onSubmit({
                  title: "Go back to the prices in .env?",
                  description: "The prices saved here are removed and the server's BILLING_ settings apply from now on.",
                  confirmLabel: "Use .env prices",
                  send: (code) => api(`${PATH}/prices`, { method: "PUT", body: { prices: null, code }, toast: "The server's prices apply" }),
                })
              }
            >
              <RotateCcw aria-hidden /> Use .env
            </Button>
          )}
        </CardFooter>
      </form>
    </Card>
  );
}

/** Our own GST registration. Saving it starts adding GST to wallet money, so it must not be filled in before there is one. */
function Gst({ tax, onSubmit }: { tax: PlatformTax | null; onSubmit: (p: Pending) => void }) {
  const api = useApi();
  const [value, setValue] = useState<Party>(tax ?? { name: "", address: "", state: "", gstin: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const send = (next: PlatformTax | null, toast: string) => (code: string) => api(`${PATH}/tax`, { method: "PUT", body: { tax: next, code }, toast });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = platformTaxSchema.safeParse(value);
    setErrors(parsed.success ? {} : errorsOf(parsed.error.issues));
    if (parsed.success)
      onSubmit({
        title: tax ? "Change the GST details?" : "Start adding GST?",
        description: "From now on 18% GST is added when a customer puts money in the wallet, and receipts show these details. Receipts already given stay as they are.",
        confirmLabel: "Save",
        send: send(parsed.data, "GST details saved"),
      });
  };
  return (
    <Card>
      <form onSubmit={submit} className="flex flex-col gap-6">
        <CardHeader>
          <CardTitle>GST</CardTitle>
          <CardDescription>Fill this in once the company is registered. Until then no GST may be collected, and none is added.</CardDescription>
          <CardAction>
            <Badge variant="secondary">{tax ? "On" : "Off"}</Badge>
          </CardAction>
        </CardHeader>
        <CardContent>
          <PartyFields value={value} onChange={setValue} errors={errors} />
        </CardContent>
        <CardFooter className="gap-2">
          <Button type="submit">{tax ? "Save" : "Turn on GST"}</Button>
          {tax && (
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                onSubmit({ title: "Stop adding GST?", description: "New wallet payments are taken without GST. Do this only if the registration has ended.", confirmLabel: "Turn off GST", send: send(null, "GST is off") })
              }
            >
              Turn off
            </Button>
          )}
        </CardFooter>
      </form>
    </Card>
  );
}

function Controls({ controls, onSubmit }: { controls: PlatformControls; onSubmit: (p: Pending) => void }) {
  const api = useApi();
  const ask = (next: PlatformControls, title: string, description: string, confirmLabel: string) =>
    onSubmit({ title, description, confirmLabel, send: (code) => api(`${PATH}/controls`, { method: "PUT", body: { ...next, code }, toast: "Saved" }) });
  return (
    <Card>
      <CardHeader>
        <CardTitle>App controls</CardTitle>
        <CardDescription>Switches for the whole app, for busy or bad days.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor="signups-open">New sign-ups</FieldLabel>
            <FieldDescription>Off: nobody new can create an account or an organization. People invited by a customer still can, and existing customers are not affected.</FieldDescription>
          </FieldContent>
          <Switch
            id="signups-open"
            checked={controls.signupsOpen}
            onCheckedChange={(signupsOpen) =>
              ask(
                { ...controls, signupsOpen },
                signupsOpen ? "Open sign-ups?" : "Close sign-ups?",
                signupsOpen ? "Anyone can create an account again." : "New people see that sign-ups are closed. Invited people can still join.",
                signupsOpen ? "Open sign-ups" : "Close sign-ups",
              )
            }
          />
        </Field>
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor="ai-on">AI answers</FieldLabel>
            <FieldDescription>
              Off: for every customer, employees stop replying and no new call, broadcast or tool starts. Calls already in progress also stop getting answers. Use it when a provider misbehaves or costs run away. Avo, the in-app assistant,
              keeps working.
            </FieldDescription>
          </FieldContent>
          <Switch
            id="ai-on"
            checked={!controls.aiPaused}
            onCheckedChange={(on) =>
              ask(
                { ...controls, aiPaused: !on },
                on ? "Turn AI answers back on?" : "Pause AI answers for every customer?",
                on ? "Employees answer new messages and calls again. Messages that came in during the pause are not answered by themselves." : "This affects every customer at once, live calls included, until you turn it back on.",
                on ? "Turn on" : "Pause AI answers",
              )
            }
          />
        </Field>
      </CardContent>
    </Card>
  );
}

/** Asks for the 6-digit code, then sends the change. A wrong code keeps the dialog open for the next one. */
function CodeDialog({ pending, onClose, onDone }: { pending: Pending | null; onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [trusted, setTrusted] = useState(false);
  const blocked = pending?.server !== undefined && !trusted;
  const close = () => {
    setCode("");
    setTrusted(false);
    setError(undefined);
    onClose();
  };
  const send = async (value: string) => {
    if (!pending || busy || blocked || value.length !== 6) return;
    setBusy(true);
    setError(undefined);
    try {
      await pending.send(value);
      setCode("");
      setTrusted(false);
      onDone();
    } catch (err) {
      setCode("");
      setError(err instanceof ApiRequestError ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={pending !== null} onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            void send(code);
          }}
        >
          <DialogHeader>
            <DialogTitle>{pending?.title}</DialogTitle>
            <DialogDescription>{pending?.description}</DialogDescription>
          </DialogHeader>
          {pending?.server && <CustomServerWarning type={pending.server.type} server={pending.server.name} accepted={trusted} onAccept={setTrusted} />}
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor="confirm-code">Code from your authenticator app</FieldLabel>
            <CodeInput id="confirm-code" value={code} onChange={setCode} onComplete={(v) => void send(v)} disabled={busy || blocked} autoFocus />
            {error ? <FieldError className="wrap-anywhere">{error}</FieldError> : <FieldDescription>Each code works once. Wait for the next one if you just used it.</FieldDescription>}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || blocked || code.length !== 6}>
              {busy && <Spinner />} {pending?.confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
