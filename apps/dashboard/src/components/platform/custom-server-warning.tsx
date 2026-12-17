"use client";

// Asked before a server whose address an owner typed in gets every customer's data. Vendors with a fixed address are not asked about.
import type { PlatformDefaultProvider } from "@workforce/shared";
import { PLATFORM_CATALOG } from "@workforce/shared";
import { TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";

type Type = PlatformDefaultProvider["type"];

const SENT: Partial<Record<Type, string>> = {
  llm: "Every message, with names, phone numbers and other private details,",
  stt: "What callers say, with names, phone numbers and other private details,",
  tts: "Everything your customers' employees say on calls",
  email: "Every email, sign-in emails included,",
  storage: "Every new document and call recording",
};

/** The server the data would go to, when its address is typed in by hand; else null. */
export function customServer(type: Type, providerId: string | null, configuration: Record<string, unknown>): string | null {
  const field = PLATFORM_CATALOG.find((m) => m.type === type && m.id === providerId)?.configFields.find((f) => f.kind === "url" || (f.key === "host" && f.kind === "text"));
  const address = field && String(configuration[field.key] ?? "").trim();
  if (!address) return null;
  return URL.canParse(address) ? new URL(address).host || address : address;
}

export function CustomServerWarning({ type, server, accepted, onAccept }: { type: Type; server: string; accepted: boolean; onAccept: (accepted: boolean) => void }) {
  return (
    <Alert className="border-warning/40">
      <TriangleAlert className="text-warning" aria-hidden />
      <AlertTitle className="line-clamp-none wrap-anywhere">Customers&apos; data will go to {server}</AlertTitle>
      <AlertDescription className="min-w-0 gap-3 wrap-anywhere">
        {SENT[type]} from customers without their own provider goes to this server. Use it only if you know who runs it and what they do with the data.
        <Field orientation="horizontal">
          <Checkbox id="trust-server" checked={accepted} onCheckedChange={(v) => onAccept(v === true)} />
          <FieldLabel htmlFor="trust-server" className="font-normal text-foreground">
            I know who runs this server and I trust it
          </FieldLabel>
        </Field>
      </AlertDescription>
    </Alert>
  );
}
