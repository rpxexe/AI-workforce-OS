"use client";

// The prepaid wallet on the Billing page: adding money through Razorpay's payment window, who receipts are made out to, the
// statement and the receipts. The server asks Razorpay whether money arrived; nothing here decides that.
import {
  billingDetailsSchema,
  GST_STATES,
  gstOn,
  TOP_UP_MAX_INR,
  TOP_UP_MIN_INR,
  WALLET_ENTRY_LABELS,
  type TopUpOrder,
  type TopUpRecord,
  type WalletEntryPage,
  type WalletOverview,
} from "@workforce/shared";
import { FileText, Receipt, TriangleAlert, Wallet } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, LoadingState, StatTile } from "@/components/states";
import { TablePager, useCursorPaged } from "@/components/table-pager";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApi, useApiQuery } from "@/lib/api";
import { receiptHtml, rupees } from "@/lib/receipt";

type Razorpay = new (options: {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  handler: () => void;
}) => { open: () => void };

/** Razorpay's script, loaded the first time someone pays. A failed load can be tried again. */
let script: Promise<Razorpay> | undefined;
const loadRazorpay = () =>
  (script ??= new Promise<Razorpay>((resolve, reject) => {
    const el = document.createElement("script");
    el.src = "https://checkout.razorpay.com/v1/checkout.js";
    el.onload = () => resolve((window as unknown as { Razorpay: Razorpay }).Razorpay);
    el.onerror = () => {
      script = undefined;
      el.remove();
      reject(new Error("The payment window did not load. Check your connection, or turn off your ad blocker, and try again."));
    };
    document.head.append(el);
  }));

const PRESETS = [1_000, 5_000, 10_000, 25_000];
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** The balance with its one action, and a warning while money is short. */
export function WalletBalance({ wallet, isAdmin, onChanged }: { wallet: WalletOverview; isAdmin: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState<"money" | "details" | null>(null);
  const empty = wallet.balanceInr <= 0;
  return (
    <div className="flex flex-col gap-3">
      {wallet.low && (
        <Alert variant={empty ? "destructive" : "default"}>
          <TriangleAlert aria-hidden />
          <AlertTitle>{empty ? "The wallet is empty" : "The wallet is running low"}</AlertTitle>
          <AlertDescription>
            {empty ? "AI employees do not answer and calls do not start until money is added." : "At zero, AI employees stop answering and new calls stop."}
            {!isAdmin && " Ask an admin to add money."}
          </AlertDescription>
        </Alert>
      )}
      <StatTile label="Wallet balance" icon={Wallet} value={rupees(wallet.balanceInr)} hint="Every use and your plan fee are taken from here. Money added stays in the wallet and is not refunded.">
        {isAdmin && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setOpen(wallet.gst && !wallet.details ? "details" : "money")}>Add money</Button>
            <Button variant="outline" onClick={() => setOpen("details")}>
              Billing details
            </Button>
          </div>
        )}
      </StatTile>
      {/* Mounted while open, so each opening starts fresh. */}
      {open === "money" && <AddMoney wallet={wallet} onClose={() => setOpen(null)} onChanged={onChanged} />}
      {open === "details" && <Details wallet={wallet} onClose={() => setOpen(null)} onChanged={onChanged} />}
    </div>
  );
}

function AddMoney({ wallet, onClose, onChanged }: { wallet: WalletOverview; onClose: () => void; onChanged: () => void }) {
  const api = useApi();
  const [value, setValue] = useState("5000");
  const [busy, setBusy] = useState(false);
  const amount = Number(value);
  const valid = Number.isInteger(amount) && amount >= TOP_UP_MIN_INR && amount <= TOP_UP_MAX_INR;
  const gst = valid && wallet.gstState && wallet.details ? gstOn(amount * 100, wallet.gstState, wallet.details.state) : null;
  const gstInr = gst ? (gst.cgstPaise + gst.sgstPaise + gst.igstPaise) / 100 : 0;

  const pay = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    try {
      const Razorpay = await loadRazorpay();
      const order = await api<TopUpOrder>("/billing/wallet/top-ups", { method: "POST", body: { amountInr: amount } });
      const confirm = async () => {
        try {
          const { paid } = await api<{ paid: boolean }>(`/billing/wallet/top-ups/${order.id}/check`, { method: "POST" });
          if (paid) toast.success(`${rupees(amount)} added to the wallet`);
          else toast.info("Payment received. It shows here as soon as the bank confirms it, usually within minutes.");
        } catch {
          // The toast in useApi says why; the server also hears from Razorpay itself.
        }
        onChanged();
      };
      // This dialog closes first: it would keep the keyboard and clicks away from Razorpay's window.
      onClose();
      new Razorpay({ key: order.keyId, order_id: order.orderId, amount: order.totalPaise, currency: "INR", name: "Avoxbot", description: "Add money to the wallet", handler: () => void confirm() }).open();
    } catch (err) {
      setBusy(false);
      // API failures have shown their own toast.
      if (err instanceof Error && err.constructor === Error) toast.error(err.message);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={pay} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>Add money</DialogTitle>
            <DialogDescription>Pay by UPI, card or net banking.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <ToggleGroup type="single" variant="outline" value={value} onValueChange={(v) => v && setValue(v)} aria-label="Amount" className="flex-wrap">
              {PRESETS.map((p) => (
                <ToggleGroupItem key={p} value={String(p)}>
                  ₹{p.toLocaleString("en-IN")}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Field data-invalid={!valid || undefined}>
              <FieldLabel htmlFor="wallet-amount">Amount in rupees</FieldLabel>
              <Input id="wallet-amount" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.trim())} aria-invalid={!valid} />
              {valid ? (
                <FieldDescription>
                  {gst ? `Plus ${rupees(gstInr)} GST. ${rupees(amount)} goes into the wallet.` : "All of it goes into the wallet."}
                </FieldDescription>
              ) : (
                <FieldError>
                  Enter whole rupees from {TOP_UP_MIN_INR.toLocaleString("en-IN")} to {TOP_UP_MAX_INR.toLocaleString("en-IN")}
                </FieldError>
              )}
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || busy}>
              {busy ? "Opening…" : `Pay ${rupees(valid ? amount + gstInr : 0)}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Name, address, state and GSTIN, for a customer's receipts or the platform's own registration. */
export function PartyFields({ value, onChange, errors, gstinHelp }: { value: Party; onChange: (v: Party) => void; errors: Record<string, string>; gstinHelp: string }) {
  const set = (key: keyof Party) => (v: string) => onChange({ ...value, [key]: v });
  return (
    <FieldGroup>
      <Field data-invalid={!!errors.name || undefined}>
        <FieldLabel htmlFor="party-name">Legal name</FieldLabel>
        <Input id="party-name" autoComplete="organization" value={value.name} onChange={(e) => set("name")(e.target.value)} aria-invalid={!!errors.name} />
        {errors.name && <FieldError>{errors.name}</FieldError>}
      </Field>
      <Field data-invalid={!!errors.address || undefined}>
        <FieldLabel htmlFor="party-address">Address</FieldLabel>
        <Textarea id="party-address" autoComplete="street-address" value={value.address} onChange={(e) => set("address")(e.target.value)} aria-invalid={!!errors.address} />
        {errors.address && <FieldError>{errors.address}</FieldError>}
      </Field>
      <Field data-invalid={!!errors.state || undefined}>
        <FieldLabel htmlFor="party-state">State</FieldLabel>
        <Select value={value.state} onValueChange={set("state")}>
          <SelectTrigger id="party-state" aria-invalid={!!errors.state}>
            <SelectValue placeholder="Choose the state" />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(GST_STATES)
              .sort((a, b) => a[1].localeCompare(b[1]))
              .map(([code, name]) => (
                <SelectItem key={code} value={code}>
                  {name}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        {errors.state && <FieldError>{errors.state}</FieldError>}
      </Field>
      <Field data-invalid={!!errors.gstin || undefined}>
        <FieldLabel htmlFor="party-gstin">GSTIN</FieldLabel>
        <Input id="party-gstin" value={value.gstin} onChange={(e) => set("gstin")(e.target.value)} aria-invalid={!!errors.gstin} />
        {errors.gstin ? <FieldError>{errors.gstin}</FieldError> : <FieldDescription>{gstinHelp}</FieldDescription>}
      </Field>
    </FieldGroup>
  );
}
export type Party = { name: string; address: string; state: string; gstin: string };
export const errorsOf = (issues: { path: PropertyKey[]; message: string }[]) => Object.fromEntries(issues.map((i) => [String(i.path[0]), i.message]));

function Details({ wallet, onClose, onChanged }: { wallet: WalletOverview; onClose: () => void; onChanged: () => void }) {
  const api = useApi();
  const [value, setValue] = useState<Party>({ name: "", address: "", state: "", ...wallet.details, gstin: wallet.details?.gstin ?? "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = billingDetailsSchema.safeParse({ ...value, gstin: value.gstin.trim() || null });
    if (!parsed.success) return setErrors(errorsOf(parsed.error.issues));
    setBusy(true);
    try {
      await api("/billing/wallet/details", { method: "PUT", body: parsed.data, toast: "Billing details saved" });
      onChanged();
      onClose();
    } catch {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={save} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>Billing details</DialogTitle>
            <DialogDescription>
              {wallet.gst && !wallet.details ? "Needed once before you add money: the GST depends on your state. " : ""}New receipts are made out to these.
            </DialogDescription>
          </DialogHeader>
          <PartyFields value={value} onChange={setValue} errors={errors} gstinHelp="Leave empty if you are not registered for GST." />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Money in and out, newest first. */
export function Statement() {
  const paged = useCursorPaged("wallet");
  const page = useApiQuery<WalletEntryPage>(`/billing/wallet/entries?${paged.query}`, { keepPrevious: true });
  const rows = page.data?.data ?? [];
  if (page.error) return <ErrorState message={page.error.message} onRetry={page.reload} />;
  if (!page.data) return <LoadingState />;
  if (rows.length === 0) return <EmptyState icon={Receipt} title="Nothing yet" description="Money you add and everything taken from the wallet appear here." />;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Statement</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Details</TableHead>
              <TableHead className="text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="whitespace-nowrap text-muted-foreground">{date(e.createdAt)}</TableCell>
                <TableCell>{WALLET_ENTRY_LABELS[e.kind]}</TableCell>
                <TableCell className="text-muted-foreground">{e.description}</TableCell>
                <TableCell className="text-right tabular-nums">{e.amountInr > 0 ? `+${rupees(e.amountInr)}` : `−${rupees(-e.amountInr)}`}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <TablePager {...paged.pager({ nextCursor: page.loading ? null : page.data.nextCursor, prevCursor: page.loading ? null : page.data.prevCursor, rows: page.loading ? 1 : rows.length })} />
      </CardContent>
    </Card>
  );
}

/** Opens the receipt in its own tab, where the browser prints it or saves it as PDF. */
const openReceipt = (r: TopUpRecord) => {
  const url = URL.createObjectURL(new Blob([receiptHtml(r)], { type: "text/html" }));
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

export function Receipts() {
  const { data, error, reload } = useApiQuery<TopUpRecord[]>("/billing/wallet/receipts");
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (!data) return <LoadingState />;
  if (data.length === 0) return <EmptyState icon={FileText} title="No receipts yet" description="Each time money is added, its receipt appears here." />;
  return (
    <Card>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Receipt</TableHead>
              <TableHead>Date</TableHead>
              <TableHead className="text-right">To the wallet</TableHead>
              <TableHead className="text-right">GST</TableHead>
              <TableHead className="text-right">Paid</TableHead>
              <TableHead className="w-24">
                <span className="sr-only">Open</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium">{r.receiptNumber}</TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{r.paidAt && date(r.paidAt)}</TableCell>
                <TableCell className="text-right tabular-nums">{rupees(r.amountPaise / 100)}</TableCell>
                <TableCell className="text-right tabular-nums">{rupees((r.totalPaise - r.amountPaise) / 100)}</TableCell>
                <TableCell className="text-right tabular-nums">{rupees(r.totalPaise / 100)}</TableCell>
                <TableCell>
                  <Button variant="ghost" size="sm" onClick={() => openReceipt(r)} aria-label={`Open receipt ${r.receiptNumber}`}>
                    Open
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
