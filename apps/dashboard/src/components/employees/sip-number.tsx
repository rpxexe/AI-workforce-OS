"use client";

import type { PhoneNumberInfo } from "@workforce/shared";
import { ChevronDown, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { ApiRequestError, useApi } from "@/lib/api";

const left = (until: string | null) => Math.max(0, Math.ceil((new Date(until ?? 0).getTime() - Date.now()) / 1000));

/** A SIP number's status, the URLs to give the trunk, its setup steps, and the verification call. */
export function SipNumber({ base, number, canEdit, onChanged }: { base: string; number: PhoneNumberInfo; canEdit: boolean; onChanged: () => void }) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string | null>(number.verifyExpiresAt ?? null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  // `seconds` is set where the window opens; the effect only counts it down.
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setSeconds(left(expiresAt)), 1000);
    return () => clearInterval(timer);
  }, [open, expiresAt]);

  const start = async (fresh: boolean) => {
    // A window still open (after a reload) is resumed, not replaced: each new one counts toward the daily limit.
    if (!fresh && left(number.verifyExpiresAt ?? null) > 0) {
      setExpiresAt(number.verifyExpiresAt ?? null);
      setSeconds(left(number.verifyExpiresAt ?? null));
      setCode("");
      setOpen(true);
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ expiresAt: string }>(`${base}/phone-numbers/${number.id}/verify`, { method: "POST" });
      setExpiresAt(res.expiresAt);
      setSeconds(left(res.expiresAt));
      setCode("");
      setOpen(true);
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(false);
    }
  };
  const confirm = async (value: string) => {
    setBusy(true);
    try {
      await api(`${base}/phone-numbers/${number.id}/verify/confirm`, { method: "POST", body: { code: value }, toast: `${number.number} verified` });
      setOpen(false);
      onChanged();
    } catch (err) {
      setCode("");
      // Window over: offer "Start again".
      if (err instanceof ApiRequestError && err.status === 410) {
        setExpiresAt(null);
        setSeconds(0);
      }
    } finally {
      setBusy(false);
    }
  };
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => toast.success("Copied"));

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">SIP</Badge>
        {!number.verified && <Badge variant="outline">Not verified</Badge>}
        {canEdit && !number.verified && (
          <Button size="sm" variant="outline" onClick={() => void start(false)} disabled={busy}>
            Verify
          </Button>
        )}
      </div>
      {number.sipUrls && (
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button size="sm" variant="ghost" className="px-1">
              Trunk setup <ChevronDown />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col gap-2 pt-1">
            <ol className="list-decimal pl-5 text-sm text-muted-foreground">
              <li>Point your carrier&apos;s trunk at your Twilio BYOC trunk or Telnyx SIP connection.</li>
              <li>Set the Voice URL and the status callback to the addresses below.</li>
              <li>Verify the number: it takes and places calls only after that.</li>
            </ol>
            {(
              [
                ["Voice URL", number.sipUrls.voiceUrl],
                ["Status URL", number.sipUrls.statusUrl],
              ] as const
            ).map(([label, url]) => (
              <div key={label} className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-xs text-muted-foreground">{label}</span>
                <code className="min-w-0 flex-1 truncate text-xs">{url}</code>
                <Button size="icon-sm" variant="ghost" aria-label={`Copy ${label}`} onClick={() => copy(url)}>
                  <Copy />
                </Button>
              </div>
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Verify {number.number}</DialogTitle>
            <DialogDescription>Call {number.number} from any phone now. Our line will read a 6-digit code.</DialogDescription>
          </DialogHeader>
          <InputOTP maxLength={6} value={code} onChange={setCode} onComplete={(v) => void confirm(v)} disabled={busy || seconds === 0}>
            <InputOTPGroup>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <InputOTPSlot key={i} index={i} />
              ))}
            </InputOTPGroup>
          </InputOTP>
          <DialogFooter className="items-center sm:justify-between">
            <span className="text-sm text-muted-foreground tabular-nums">
              {seconds > 0 ? `Code valid for ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "The code has expired."}
            </span>
            {seconds === 0 && (
              <Button size="sm" variant="outline" onClick={() => void start(true)} disabled={busy}>
                Start again
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
