"use client";

import { addCallConsentsSchema, NUMBER_HEALTH_DAYS, NUMBER_HEALTH_MIN_CALLS, type NumberHealth } from "@workforce/shared";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useApi } from "@/lib/api";

const LEVELS = {
  unknown: { label: "Not enough calls", className: "" },
  good: { label: "Healthy", className: "border-success/40 bg-success/10 text-success" },
  watch: { label: "Watch", className: "border-warning/40 bg-warning/10 text-warning" },
  poor: { label: "Rarely answered", className: "border-destructive/40 bg-destructive/10 text-destructive" },
} as const;

/** How often people answer calls from this number: carriers flag numbers as spam without saying so. */
export function NumberHealthBadge({ health }: { health: NumberHealth }) {
  const { label, className } = LEVELS[health.level];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" tabIndex={0} className={className}>
          {label}
          {health.answerRate !== null && ` ${health.answerRate}%`}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">
        {health.answerRate === null
          ? `Shown after ${NUMBER_HEALTH_MIN_CALLS} calls in ${NUMBER_HEALTH_DAYS} days. ${health.calls} so far.`
          : `People answered ${health.answerRate}% of ${health.calls} calls in the last ${NUMBER_HEALTH_DAYS} days. A low rate can mean phones show this number as spam: call less from it, or use another.`}
      </TooltipContent>
    </Tooltip>
  );
}

/** Consent records for a 140 number: it calls only people whose consent is on record. */
export function ConsentDialog() {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [phones, setPhones] = useState("");
  const [source, setSource] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const list = phones.split(/[\s,;]+/).filter(Boolean);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const body = addCallConsentsSchema.safeParse({ phones: list, source });
    if (!body.success) {
      const issue = body.error.issues[0]!;
      const bad = issue.path[0] === "phones" && typeof issue.path[1] === "number" ? `${list[issue.path[1]]}: ` : "";
      return setError(bad + issue.message);
    }
    setError(undefined);
    setBusy(true);
    try {
      await api("/call-consents", { method: "POST", body: body.data, toast: "Consent recorded" });
      setPhones("");
      setOpen(false);
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(false);
    }
  };
  const withdraw = async () => {
    setBusy(true);
    try {
      await api(`/call-consents/${encodeURIComponent(list[0]!)}`, { method: "DELETE", toast: `Consent of ${list[0]} withdrawn` });
      setPhones("");
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      140 number: calls only people with consent on record.
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button size="sm" variant="outline">
            Consent records
          </Button>
        </DialogTrigger>
        <DialogContent>
          <form onSubmit={add} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Consent records</DialogTitle>
              <DialogDescription>People who agreed to promotional calls from your organization.</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="consent-phones">Phone numbers</Label>
              <Textarea id="consent-phones" value={phones} onChange={(e) => setPhones(e.target.value)} placeholder="+919811000001" rows={5} className="font-mono" aria-describedby="consent-hint" />
              <p id="consent-hint" className="text-xs text-muted-foreground">
                One per line, in international format. To withdraw consent, enter one number and choose Withdraw.
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="consent-source">How they agreed</Label>
              <Input id="consent-source" value={source} onChange={(e) => setSource(e.target.value)} maxLength={200} placeholder="Website form, March 2026" />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => void withdraw()} disabled={busy || list.length !== 1}>
                Withdraw
              </Button>
              <Button type="submit" disabled={busy || list.length === 0 || source.trim() === ""}>
                Record consent
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
