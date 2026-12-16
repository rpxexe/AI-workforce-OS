"use client";

import type { CallSummary, PhoneNumberInfo } from "@workforce/shared";
import { PhoneForwarded } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useTeam } from "@/components/settings/team-phones";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useApi, useApiQuery } from "@/lib/api";

/**
 * Click-to-call (human bridge): rings the salesperson first, then this customer, from one of the workspace's numbers.
 * Both hear that the call is recorded.
 */
export function BridgeCallDialog({ workspaceId, lead }: { workspaceId: string; lead: string }) {
  const api = useApi();
  const base = `/workspaces/${workspaceId}`;
  const [open, setOpen] = useState(false);
  const numbers = useApiQuery<PhoneNumberInfo[]>(open ? `${base}/phone-numbers` : null);
  const usable = (numbers.data ?? []).filter((n) => n.verified);
  const [numberId, setNumberId] = useState<string>();
  const [salesperson, setSalesperson] = useState("");
  const [person, setPerson] = useState("");
  const team = (useTeam(open).team ?? []).filter((m) => m.phone);
  const [busy, setBusy] = useState(false);
  const chosen = numberId ?? usable[0]?.id;

  const place = async (event: FormEvent) => {
    event.preventDefault();
    if (!chosen) return;
    setBusy(true);
    try {
      await api<CallSummary>(`${base}/calls/bridge`, {
        method: "POST",
        body: { phoneNumberId: chosen, salesperson: salesperson.trim(), lead, ...(person && { salespersonId: person }) },
        toast: { loading: "Placing the call…", success: `Ringing ${salesperson.trim()}, then ${lead}` },
      });
      setOpen(false);
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <PhoneForwarded aria-hidden />
          Call with a salesperson
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={place} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Call with a salesperson</DialogTitle>
            <DialogDescription>
              We ring the salesperson first. When they answer, we call {lead} and connect them. Both hear that the call is recorded.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bridge-from">Call from</Label>
            <Select value={chosen} onValueChange={setNumberId} disabled={usable.length === 0}>
              <SelectTrigger id="bridge-from" className="w-full">
                <SelectValue placeholder={numbers.data ? "No number can call yet" : "Loading numbers…"} />
              </SelectTrigger>
              <SelectContent>
                {usable.map((n) => (
                  <SelectItem key={n.id} value={n.id}>
                    {n.number}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {team.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="bridge-person">Team member</Label>
              <Select
                value={person}
                onValueChange={(id) => {
                  setPerson(id);
                  setSalesperson(team.find((m) => m.userId === id)?.phone ?? "");
                }}
              >
                <SelectTrigger id="bridge-person" className="w-full">
                  <SelectValue placeholder="Choose a person, or type a phone below" />
                </SelectTrigger>
                <SelectContent>
                  {team.map((m) => (
                    <SelectItem key={m.userId} value={m.userId}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bridge-salesperson">Salesperson&apos;s phone</Label>
            <Input id="bridge-salesperson" value={salesperson} onChange={(e) => {
                // A typed phone is no longer the chosen person's.
                setSalesperson(e.target.value);
                setPerson("");
              }} placeholder="+919811000002" inputMode="tel" className="font-mono" required />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy || !chosen || salesperson.trim() === ""}>
              {busy ? "Calling" : "Call"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
