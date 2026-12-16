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
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiRequestError, useApi } from "@/lib/api";

const left = (until: string | null) => Math.max(0, Math.ceil((new Date(until ?? 0).getTime() - Date.now()) / 1000));

/** The carrier's side of the setup. "Your trunk" is the Twilio BYOC trunk or Telnyx SIP connection that reaches us. */
const CARRIERS: Record<string, { name: string; steps: string[] }> = {
  other: { name: "Another carrier", steps: ["Send the number's incoming calls to the SIP address of your trunk.", "For outgoing calls, add your carrier's SIP address and login to your trunk."] },
  vobiz: {
    name: "Vobiz",
    steps: [
      "In the Vobiz console, open SIP Trunk > Inbound Trunks and create a trunk that sends calls to the SIP address of your trunk. Link the number to it.",
      "For outgoing calls, create an outbound trunk in Vobiz with authentication on.",
      "Add its own domain (<your domain>.sip.vobiz.ai, not sip.vobiz.ai), username and password to your trunk.",
    ],
  },
  exotel: {
    name: "Exotel",
    steps: [
      "Ask Exotel to turn on SIP trunking for your account, then create a trunk and map the number to it.",
      "Set the trunk's destination URI to the SIP address of your trunk. Use its host name, with TLS on port 5061.",
      "In App Bazaar, make a flow with a Connect applet that dials sip:<trunk id>, and assign the number to that flow.",
      "For outgoing calls, allow your trunk's IP addresses in Exotel.",
    ],
  },
  ringcentral: {
    name: "RingCentral",
    steps: [
      "RingCentral lines cannot always send calls to a SIP address. Ask RingCentral whether your plan can.",
      "If it cannot, add a Twilio or Telnyx number here instead, and forward the RingCentral line to it (Call rules > Forward all calls).",
    ],
  },
};

/** A SIP number's status, the URLs to give the trunk, its setup steps, and the verification call. */
export function SipNumber({ base, number, canEdit, onChanged }: { base: string; number: PhoneNumberInfo; canEdit: boolean; onChanged: () => void }) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [carrier, setCarrier] = useState("other");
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
            <div className="flex max-w-xs flex-col gap-1.5">
              <Label htmlFor={`carrier-${number.id}`} className="text-xs">
                Carrier
              </Label>
              <Select value={carrier} onValueChange={setCarrier}>
                <SelectTrigger id={`carrier-${number.id}`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(CARRIERS).map(([id, c]) => (
                    <SelectItem key={id} value={id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <ol className="max-w-prose list-decimal pl-5 text-sm text-muted-foreground">
              <li>Create your trunk: a BYOC trunk in Twilio, or a SIP connection in Telnyx. Set its Voice URL and status callback to the addresses below.</li>
              {CARRIERS[carrier]!.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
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
