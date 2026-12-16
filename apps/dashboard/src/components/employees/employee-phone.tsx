"use client";

import { DEFAULT_INBOUND_GREETING, isPromotionalNumber, type CallPage, type CallRecordingSetting, type CallSummary, type PhoneNumberInfo, type ProviderSettings } from "@workforce/shared";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { CallRow } from "@/components/calls/call-meta";
import { CallSheet, callTitle, useOpenCall } from "@/components/calls/call-view";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { SwitchRow } from "./employee-channels";
import { ConsentDialog, NumberHealthBadge } from "./number-consent";
import { NumberRouting } from "./number-routing";
import { SipNumber } from "./sip-number";
import { useApi, useApiQuery } from "@/lib/api";

/** What callers hear first on one number. Empty means the default greeting, said in the employee's language. */
function NumberGreeting({ base, number, canEdit, onSaved }: { base: string; number: PhoneNumberInfo; canEdit: boolean; onSaved: () => void }) {
  const api = useApi();
  const custom = number.greeting === DEFAULT_INBOUND_GREETING ? "" : number.greeting;
  const [draft, setDraft] = useState(custom);
  const [saving, setSaving] = useState(false);
  const id = `greeting-${number.id}`;
  if (!canEdit) return <p className="text-xs text-muted-foreground">Greeting: {custom || "default, in the employee's language"}</p>;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api(`${base}/phone-numbers/${number.id}`, {
        method: "PATCH",
        body: { greeting: draft.trim() || null },
        toast: draft.trim() ? "Greeting saved" : "Back to the default greeting",
      });
      onSaved();
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={save} className="flex flex-wrap items-end gap-2">
      <div className="flex min-w-64 flex-1 flex-col gap-1.5">
        <Label htmlFor={id} className="text-xs">
          Greeting
        </Label>
        <Input
          id={id}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={300}
          placeholder="Default greeting, in the employee's language"
          aria-describedby={`${id}-hint`}
        />
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          The first thing callers hear. {"{name}"} becomes the employee&apos;s name. Leave empty for the default.
        </p>
      </div>
      <Button type="submit" size="sm" variant="outline" disabled={saving || draft.trim() === custom}>
        {saving ? "Saving" : "Save"}
      </Button>
    </form>
  );
}

/** The phone-account select's value for "no connectionId": the organization's default, else the platform's accounts. */
const ORG_DEFAULT = "default";

/** The employee's phone numbers, outbound calls, call recording, and recent calls with their transcripts and recordings. */
export function EmployeePhone({
  workspaceId,
  employeeId,
  canEdit,
  live,
}: {
  workspaceId: string;
  employeeId: string;
  canEdit: boolean;
  /** Published and active: only then does it answer or make calls. */
  live: boolean;
}) {
  const api = useApi();
  const base = `/workspaces/${workspaceId}`;
  const numbers = useApiQuery<PhoneNumberInfo[]>(`${base}/phone-numbers`);
  const calls = useApiQuery<CallPage>(`${base}/calls?employeeId=${employeeId}&limit=10`);
  const recording = useApiQuery<CallRecordingSetting>(`${base}/employees/${employeeId}/call-recording`);
  // Only admins add numbers, so only they need the organization's phone accounts.
  const providers = useApiQuery<ProviderSettings>(canEdit ? "/providers/settings" : null);
  const phoneAccounts = (providers.data?.connections ?? []).filter((c) => c.providerType === "telephony" && c.status === "active");
  const [account, setAccount] = useState(ORG_DEFAULT);
  const [newNumber, setNewNumber] = useState("");
  const [via, setVia] = useState<"account" | "sip">("account");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState<"add" | "call" | string>();
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [openCall, setOpenCall] = useOpenCall();

  if (numbers.error) return <p className="text-sm text-destructive">{numbers.error.message}</p>;
  if (!numbers.data) return <Skeleton className="h-24 w-full" />;
  const mine = numbers.data.filter((n) => n.employeeId === employeeId);
  const openRow = calls.data?.data.find((c) => c.id === openCall);

  const run = async (what: string, action: () => Promise<void>) => {
    setBusy(what);
    try {
      await action();
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(undefined);
    }
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    const number = newNumber.trim();
    void run("add", async () => {
      await api(`${base}/phone-numbers`, {
        method: "POST",
        body: { number, employeeId, via, ...(account !== ORG_DEFAULT && { connectionId: account }) },
        toast: { loading: `Connecting ${number}…`, success: `${number} connected` },
      });
      setNewNumber("");
      numbers.reload();
    });
  };
  const place = (event: FormEvent) => {
    event.preventDefault();
    void run("call", async () => {
      await api<CallSummary>(`${base}/employees/${employeeId}/calls`, {
        method: "POST",
        body: { to: to.trim() },
        toast: { loading: "Placing call…", success: `Calling ${to.trim()}` },
      });
      calls.reload();
    });
  };
  const remove = (n: PhoneNumberInfo) =>
    setConfirm({
      title: `Stop answering ${n.number}?`,
      description: "Callers will hear that the number is not in service. The number stays in your phone provider account.",
      confirmLabel: "Remove number",
      onConfirm: () =>
        void run(n.id, async () => {
          await api(`${base}/phone-numbers/${n.id}`, { method: "DELETE", toast: `${n.number} removed` });
          numbers.reload();
        }),
    });
  const reconnect = (n: PhoneNumberInfo) =>
    void run(n.id, async () => {
      await api(`${base}/phone-numbers/${n.id}/reconnect`, {
        method: "POST",
        toast: { loading: `Reconnecting ${n.number}…`, success: `${n.number} now points at this server again` },
      });
    });
  const setRecording = (enabled: boolean) =>
    void run("recording", async () => {
      const saved = await api<CallRecordingSetting>(`${base}/employees/${employeeId}/call-recording`, {
        method: "PUT",
        body: { enabled },
        toast: enabled ? "Calls will be recorded from the next one" : "Calls will no longer be recorded",
      });
      recording.setData(saved);
    });
  return (
    <div className="flex flex-col gap-5">
      {!live && <p className="text-sm text-muted-foreground">Publish this employee to let it answer and make calls.</p>}

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Phone numbers</h3>
        {mine.length === 0 ? (
          <p className="text-sm text-muted-foreground">No number yet. Add one from your phone provider account.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {mine.map((n) => (
              <li key={n.id} className="flex flex-wrap items-start justify-between gap-2">
                <span className="flex flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm tabular-nums">{n.number}</span>
                    {n.health && <NumberHealthBadge health={n.health} />}
                  </span>
                  {canEdit && isPromotionalNumber(n.number) && <ConsentDialog />}
                  {n.via === "sip" && <SipNumber base={base} number={n} canEdit={canEdit} onChanged={numbers.reload} />}
                  <NumberGreeting key={n.greeting} base={base} number={n} canEdit={canEdit} onSaved={numbers.reload} />
                  <NumberRouting base={base} number={n} canEdit={canEdit} onSaved={numbers.reload} />
                </span>
                {canEdit && (
                  <span className="flex gap-2">
                    {n.via !== "sip" && (
                      <Button size="sm" variant="ghost" onClick={() => reconnect(n)} disabled={busy !== undefined}>
                        Reconnect
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => remove(n)} disabled={busy !== undefined}>
                      Remove
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form onSubmit={add} className="flex flex-wrap items-end gap-2">
            <RadioGroup value={via} onValueChange={(v) => setVia(v as "account" | "sip")} className="w-full">
              <div className="flex items-center gap-2">
                <RadioGroupItem value="account" id="via-account" />
                <Label htmlFor="via-account">Number on my Twilio/Telnyx account</Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="sip" id="via-sip" />
                <Label htmlFor="via-sip">Number on my own carrier (SIP trunk)</Label>
              </div>
            </RadioGroup>
            <div className="flex min-w-48 flex-1 flex-col gap-1.5 sm:max-w-xs">
              <Label htmlFor="phone-number" className="text-xs">
                Add a number
              </Label>
              <Input
                id="phone-number"
                value={newNumber}
                onChange={(e) => setNewNumber(e.target.value)}
                placeholder="+14155550100"
                inputMode="tel"
                className="font-mono"
              />
            </div>
            {phoneAccounts.length > 0 && (
              <div className="flex min-w-48 flex-1 flex-col gap-1.5 sm:max-w-xs">
                <Label htmlFor="phone-account" className="text-xs">
                  Phone account
                </Label>
                <Select value={account} onValueChange={setAccount}>
                  <SelectTrigger id="phone-account" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ORG_DEFAULT}>Organization default</SelectItem>
                    {phoneAccounts.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.displayName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <Button type="submit" size="sm" variant="outline" disabled={busy !== undefined || newNumber.trim() === ""}>
              {busy === "add" ? "Adding" : "Add number"}
            </Button>
          </form>
        )}
      </div>

      {canEdit && mine.length > 0 && (
        <form onSubmit={place} className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-48 flex-1 flex-col gap-1.5 sm:max-w-xs">
            <Label htmlFor="call-to" className="text-xs">
              Have this employee call
            </Label>
            <Input id="call-to" value={to} onChange={(e) => setTo(e.target.value)} placeholder="+14155550123" inputMode="tel" className="font-mono" />
          </div>
          <Button type="submit" size="sm" disabled={!live || busy !== undefined || to.trim() === ""}>
            {busy === "call" ? "Calling" : "Call"}
          </Button>
        </form>
      )}

      {recording.data && (
        <SwitchRow
          id="record-calls"
          label="Record calls"
          hint="Callers hear “This call is recorded” after the greeting. Recordings go to your storage (Settings › Storage), or are kept in avoXbot without one."
          checked={recording.data.enabled}
          disabled={!canEdit || busy !== undefined}
          onChange={setRecording}
        />
      )}

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Recent calls</h3>
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={calls.reload}>
              Refresh
            </Button>
            <Button size="sm" variant="ghost" asChild>
              <Link href={`/calls?employeeId=${employeeId}`}>See all calls</Link>
            </Button>
          </div>
        </div>
        {calls.error ? (
          <p className="text-sm text-destructive">{calls.error.message}</p>
        ) : !calls.data ? (
          <Skeleton className="h-10 w-full" />
        ) : calls.data.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No calls yet.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {calls.data.data.map((c) => (
              <CallRow key={c.id} call={c} onOpen={(call) => setOpenCall(call.id)} />
            ))}
          </div>
        )}
      </div>
      <CallSheet
        workspaceId={workspaceId}
        callId={openCall}
        title={openRow && callTitle(openRow)}
        onClose={() => setOpenCall(null)}
        onChanged={calls.reload}
      />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
