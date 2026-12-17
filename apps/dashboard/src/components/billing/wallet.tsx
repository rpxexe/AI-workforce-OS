"use client";

// The prepaid wallet on the Billing page: adding money through Razorpay's payment window, who receipts are made out to, the
// statement and the receipts. The server asks Razorpay whether money arrived; nothing here decides that.
import {
  AUTO_TOP_UP_MAX_INR,
  autoTopUpSchema,
  autoTopUpSetupSchema,
  billingDetailsSchema,
  GST_STATES,
  gstOn,
  TOP_UP_MAX_INR,
  TOP_UP_MIN_INR,
  WALLET_ENTRY_LABELS,
  type AutoTopUpMethod,
  type TopUpOrder,
  type TopUpRecord,
  type WalletEntryPage,
  type WalletInvoiceRecord,
  type WalletOverview,
} from "@workforce/shared";
import { Clock, FileText, Receipt, TriangleAlert, Wallet } from "lucide-react";
import { useState, type ComponentProps, type FormEvent } from "react";
import { toast } from "sonner";
import { Skeleton as Skullet } from "skullet/react";
import { EmptyState, ErrorState, StatTile } from "@/components/states";
import { TablePager, useCursorPaged } from "@/components/table-pager";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApi, useApiQuery } from "@/lib/api";
import { invoiceHtml, invoiceMonth, receiptHtml, rupees } from "@/lib/receipt";

type Razorpay = new (options: {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  customer_id?: string;
  recurring?: "1" | boolean;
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

/** Makes the order and opens Razorpay's window for it. `close` hides our dialog, which would keep clicks and keys from that window. */
function useCheckout(onChanged: () => void) {
  const api = useApi();
  return async (path: string, body: object, done: string, close: () => void) => {
    try {
      const Razorpay = await loadRazorpay();
      const order = await api<TopUpOrder>(path, { method: "POST", body });
      const confirm = async () => {
        try {
          const { paid } = await api<{ paid: boolean }>(`/billing/wallet/top-ups/${order.id}/check`, { method: "POST" });
          if (paid) toast.success(done);
          else toast.info("Payment received. It shows here as soon as the bank confirms it, usually within minutes.");
        } catch {
          // The toast in useApi says why; the server also hears from Razorpay itself.
        }
        onChanged();
      };
      close();
      new Razorpay({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.totalPaise,
        currency: "INR",
        name: "Avoxbot",
        description: "Add money to the wallet",
        // Razorpay wants "1" for UPI and true for cards.
        ...(order.mandate && { customer_id: order.mandate.customerId, recurring: order.mandate.method === "upi" ? ("1" as const) : true }),
        handler: () => void confirm(),
      }).open();
      return true;
    } catch (err) {
      // API failures have shown their own toast.
      if (err instanceof Error && err.constructor === Error) toast.error(err.message);
      return false;
    }
  };
}

const gstFor = (wallet: WalletOverview, amountInr: number) => {
  if (!wallet.gstState || !wallet.details) return null;
  const t = gstOn(amountInr * 100, wallet.gstState, wallet.details.state);
  return (t.cgstPaise + t.sgstPaise + t.igstPaise) / 100;
};

const PRESETS = [1_000, 5_000, 10_000, 25_000];
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** The balance with its one action, and a warning while money is short. */
export function WalletBalance({ wallet, isAdmin, onChanged }: { wallet: WalletOverview; isAdmin: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState<"money" | "auto" | "details" | null>(null);
  const empty = wallet.balanceInr <= 0;
  const auto = wallet.autoTopUp;
  const needDetails = wallet.gst && !wallet.details;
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
      {auto?.failed && (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden />
          <AlertTitle>Automatic top-up has stopped</AlertTitle>
          <AlertDescription>
            {auto.failed}. {isAdmin ? "Add money by hand, then open Automatic top-up and save it to try again." : "Ask an admin to check it."}
          </AlertDescription>
        </Alert>
      )}
      <StatTile label="Wallet balance" icon={Wallet} value={rupees(wallet.balanceInr)} hint="Every use and your plan fee are taken from here. Money added stays in the wallet and is not refunded.">
        {isAdmin && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setOpen(needDetails ? "details" : "money")}>Add money</Button>
            <Button variant="outline" onClick={() => setOpen(needDetails ? "details" : "auto")}>
              Automatic top-up
            </Button>
            <Button variant="outline" onClick={() => setOpen("details")}>
              Billing details
            </Button>
          </div>
        )}
        {auto && !auto.failed && (
          <p className="text-sm text-muted-foreground">
            {auto.pending
              ? `An automatic top-up of ${rupees(auto.amountInr)} is on its way. Banks take one to two days.`
              : `Adds ${rupees(auto.amountInr)} by ${auto.method === "upi" ? "UPI" : "card"} when the balance falls below ${rupees(auto.thresholdInr)}.`}
          </p>
        )}
      </StatTile>
      {/* Mounted while open, so each opening starts fresh. */}
      {open === "money" && <AddMoney wallet={wallet} onClose={() => setOpen(null)} onChanged={onChanged} />}
      {open === "auto" && <AutoTopUp wallet={wallet} onClose={() => setOpen(null)} onChanged={onChanged} />}
      {open === "details" && <Details wallet={wallet} onClose={() => setOpen(null)} onChanged={onChanged} />}
    </div>
  );
}

function AddMoney({ wallet, onClose, onChanged }: { wallet: WalletOverview; onClose: () => void; onChanged: () => void }) {
  const checkout = useCheckout(onChanged);
  const [value, setValue] = useState("5000");
  const [busy, setBusy] = useState(false);
  const amount = Number(value);
  const valid = Number.isInteger(amount) && amount >= TOP_UP_MIN_INR && amount <= TOP_UP_MAX_INR;
  const gst = valid ? gstFor(wallet, amount) : null;
  const gstInr = gst ?? 0;

  const pay = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    if (!(await checkout("/billing/wallet/top-ups", { amountInr: amount }, `${rupees(amount)} added to the wallet`, onClose))) setBusy(false);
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
                  {gst !== null ? `Plus ${rupees(gstInr)} GST. ${rupees(amount)} goes into the wallet.` : "All of it goes into the wallet."}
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

/** Permission for later payments is given with a first one; after that the amounts can change without paying. */
function AutoTopUp({ wallet, onClose, onChanged }: { wallet: WalletOverview; onClose: () => void; onChanged: () => void }) {
  const api = useApi();
  const checkout = useCheckout(onChanged);
  const now = wallet.autoTopUp;
  const [value, setValue] = useState({ method: (now?.method ?? "upi") as AutoTopUpMethod, contact: "", thresholdInr: String(now?.thresholdInr ?? 1000), amountInr: String(now?.amountInr ?? 5000) });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const amount = Number(value.amountInr);
  const gst = amount > 0 ? gstFor(wallet, amount) : null;
  const set = (key: keyof typeof value) => (v: string) => setValue((old) => ({ ...old, [key]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const typed = { ...value, thresholdInr: Number(value.thresholdInr), amountInr: amount };
    const parsed = (now ? autoTopUpSchema : autoTopUpSetupSchema).safeParse(typed);
    setErrors(parsed.success ? {} : errorsOf(parsed.error.issues));
    if (!parsed.success) return;
    setBusy(true);
    if (!now) {
      if (!(await checkout("/billing/wallet/auto", parsed.data, `${rupees(amount)} added, and automatic top-up is on`, onClose))) setBusy(false);
      return;
    }
    await change("PUT", "Automatic top-up saved", parsed.data);
  };
  const change = async (method: "PUT" | "DELETE", done: string, body?: object) => {
    setBusy(true);
    try {
      await api("/billing/wallet/auto", { method, ...(body && { body }), toast: done });
      onChanged();
      onClose();
    } catch {
      setBusy(false);
    }
  };
  const field = (key: "thresholdInr" | "amountInr" | "contact", label: string, help: string, props: ComponentProps<typeof Input>) => (
    <Field data-invalid={!!errors[key] || undefined}>
      <FieldLabel htmlFor={`auto-${key}`}>{label}</FieldLabel>
      <Input id={`auto-${key}`} value={value[key]} onChange={(e) => set(key)(e.target.value)} aria-invalid={!!errors[key]} {...props} />
      {errors[key] ? <FieldError>{errors[key]}</FieldError> : <FieldDescription>{help}</FieldDescription>}
    </Field>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-0">
        <form onSubmit={submit} className="flex flex-col">
          <DialogHeader className="px-6 pt-6 pr-12">
            <DialogTitle>Automatic top-up</DialogTitle>
            <DialogDescription>
              {now ? "Changes apply from the next top-up." : "You pay the first top-up now. That lets us take the next ones when the balance is low."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-5 px-6 py-5">
            <div className="grid items-start gap-5 sm:grid-cols-2">
              {field("thresholdInr", "When below (₹)", "Set it to at least two days of use.", { inputMode: "numeric" })}
              {field("amountInr", "Add (₹)", gst !== null ? `Plus ${rupees(gst)} GST each time.` : `At most ₹${AUTO_TOP_UP_MAX_INR.toLocaleString("en-IN")}.`, { inputMode: "numeric" })}
            </div>
            {!now && (
              <>
                <Field>
                  <FieldLabel id="auto-method">Pay with</FieldLabel>
                  <ToggleGroup type="single" variant="outline" className="w-full" aria-labelledby="auto-method" value={value.method} onValueChange={(v) => v && set("method")(v)}>
                    <ToggleGroupItem value="upi" className="flex-1">
                      UPI
                    </ToggleGroupItem>
                    <ToggleGroupItem value="card" className="flex-1">
                      Card
                    </ToggleGroupItem>
                  </ToggleGroup>
                </Field>
                {field("contact", "Mobile number", "Your bank sends its notice here a day before each payment.", { type: "tel", autoComplete: "tel", placeholder: "98765 43210" })}
              </>
            )}
            <Alert>
              <Clock aria-hidden />
              <AlertTitle>The money takes one to two days</AlertTitle>
              <AlertDescription>Banks must tell you a day before they pay. If the wallet empties first, AI employees stop until the money arrives.</AlertDescription>
            </Alert>
          </div>
          <DialogFooter className="border-t bg-muted/40 px-6 py-4">
            {now && (
              <Button type="button" variant="destructive" className="sm:mr-auto" disabled={busy} onClick={() => void change("DELETE", "Automatic top-up is off")}>
                Turn off
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {now ? (busy ? "Saving…" : "Save") : busy ? "Opening…" : `Pay ${rupees((amount || 0) + (gst ?? 0))} and turn on`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Name, address, state and, when registered, the GSTIN, for a customer's receipts or the platform's own registration.
 * A GSTIN starts with its state's code, so typing one fills the state in.
 */
export function PartyFields({ value, onChange, errors, registered = true }: { value: Party; onChange: (v: Party) => void; errors: Record<string, string>; registered?: boolean }) {
  const set = (key: keyof Party) => (v: string) => onChange({ ...value, [key]: v });
  const stateKnown = registered && value.gstin.slice(0, 2) in GST_STATES;
  const setGstin = (typed: string) => {
    const gstin = typed.replace(/\s/g, "").toUpperCase();
    const code = gstin.slice(0, 2);
    onChange({ ...value, gstin, ...(code in GST_STATES && { state: code }) });
  };
  return (
    <FieldGroup className="gap-5">
      {registered && (
        <Field data-invalid={!!errors.gstin || undefined}>
          <FieldLabel htmlFor="party-gstin">GSTIN</FieldLabel>
          <Input
            id="party-gstin"
            className="font-mono tracking-wide placeholder:tracking-wide"
            placeholder="09ABCDE1234F1Z5"
            maxLength={20}
            autoComplete="off"
            spellCheck={false}
            value={value.gstin}
            onChange={(e) => setGstin(e.target.value)}
            aria-invalid={!!errors.gstin}
          />
          {errors.gstin ? <FieldError>{errors.gstin}</FieldError> : <FieldDescription>15 characters. The state is filled in from it.</FieldDescription>}
        </Field>
      )}
      <div className="grid items-start gap-5 sm:grid-cols-2">
        <Field data-invalid={!!errors.name || undefined}>
          <FieldLabel htmlFor="party-name">{registered ? "Legal name" : "Name"}</FieldLabel>
          <Input id="party-name" autoComplete={registered ? "organization" : "name"} value={value.name} onChange={(e) => set("name")(e.target.value)} aria-invalid={!!errors.name} />
          {errors.name && <FieldError>{errors.name}</FieldError>}
        </Field>
        <Field data-invalid={!!errors.state || undefined}>
          <FieldLabel htmlFor="party-state">State</FieldLabel>
          <Select value={value.state} onValueChange={set("state")} disabled={stateKnown}>
            <SelectTrigger id="party-state" className="w-full" aria-invalid={!!errors.state}>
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
      </div>
      <Field data-invalid={!!errors.address || undefined}>
        <FieldLabel htmlFor="party-address">Address</FieldLabel>
        <Textarea
          id="party-address"
          rows={2}
          autoComplete="street-address"
          placeholder="Building, street, city, PIN code"
          spellCheck={false}
          value={value.address}
          onChange={(e) => set("address")(e.target.value)}
          aria-invalid={!!errors.address}
        />
        {errors.address && <FieldError>{errors.address}</FieldError>}
      </Field>
    </FieldGroup>
  );
}
export type Party = { name: string; address: string; state: string; gstin: string };
export const errorsOf = (issues: { path: PropertyKey[]; message: string }[]) => Object.fromEntries(issues.map((i) => [String(i.path[0]), i.message]));

function Details({ wallet, onClose, onChanged }: { wallet: WalletOverview; onClose: () => void; onChanged: () => void }) {
  const api = useApi();
  const [value, setValue] = useState<Party>({ name: "", address: "", state: "", ...wallet.details, gstin: wallet.details?.gstin ?? "" });
  const [registered, setRegistered] = useState(!!wallet.details?.gstin);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = billingDetailsSchema.safeParse({ ...value, gstin: registered ? value.gstin : null });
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
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-0">
        <form onSubmit={save} className="flex flex-col">
          <DialogHeader className="px-6 pt-6 pr-12">
            <DialogTitle>Billing details</DialogTitle>
            <DialogDescription>{wallet.gst && !wallet.details ? "Needed once before you add money, because GST depends on your state." : "Printed on your receipts from now on."}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-5 px-6 py-5">
            <ToggleGroup
              type="single"
              variant="outline"
              className="w-full"
              aria-label="GST registration"
              value={registered ? "yes" : "no"}
              onValueChange={(v) => {
                if (!v) return;
                setRegistered(v === "yes");
                setErrors({});
              }}
            >
              <ToggleGroupItem value="yes" className="flex-1">
                I have a GSTIN
              </ToggleGroupItem>
              <ToggleGroupItem value="no" className="flex-1">
                No GSTIN
              </ToggleGroupItem>
            </ToggleGroup>
            <PartyFields value={value} onChange={setValue} errors={errors} registered={registered} />
          </div>
          <DialogFooter className="border-t bg-muted/40 px-6 py-4">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save details"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE_STATEMENT: WalletEntryPage = {
  data: Array.from({ length: 6 }, (_, i) => ({ id: `sample-${i}`, kind: "usage", amountInr: -120, description: "Sample day's usage", createdAt: "2026-01-01T00:00:00.000Z" })),
  nextCursor: null,
  prevCursor: null,
};
const SAMPLE_RECEIPTS: TopUpRecord[] = Array.from({ length: 4 }, (_, i) => ({
  id: `sample-${i}`,
  receiptNumber: "R2526-000001",
  amountPaise: 100_000,
  tax: null,
  totalPaise: 118_000,
  paymentId: null,
  supplier: null,
  customer: null,
  paidAt: "2026-01-01T00:00:00.000Z",
}));

/** Money in and out, newest first. */
export function Statement() {
  const paged = useCursorPaged("wallet");
  const page = useApiQuery<WalletEntryPage>(`/billing/wallet/entries?${paged.query}`, { keepPrevious: true });
  if (page.error) return <ErrorState message={page.error.message} onRetry={page.reload} />;
  if (page.data?.data.length === 0) return <EmptyState icon={Receipt} title="Nothing yet" description="Money you add and everything taken from the wallet appear here." />;
  return (
    <Skullet data={page.data} sample={SAMPLE_STATEMENT} id="wallet-statement" label="Loading the statement">
      {(statement) => (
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
                {statement.data.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{date(e.createdAt)}</TableCell>
                    <TableCell>{WALLET_ENTRY_LABELS[e.kind]}</TableCell>
                    <TableCell className="text-muted-foreground">{e.description}</TableCell>
                    <TableCell className="text-right tabular-nums">{e.amountInr > 0 ? `+${rupees(e.amountInr)}` : `−${rupees(-e.amountInr)}`}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePager {...paged.pager({ nextCursor: page.loading ? null : statement.nextCursor, prevCursor: page.loading ? null : statement.prevCursor, rows: page.loading ? 1 : statement.data.length })} />
          </CardContent>
        </Card>
      )}
    </Skullet>
  );
}

/** Opens a receipt or invoice in its own tab, where the browser prints it or saves it as PDF. */
const openPage = (html: string) => {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

export function Receipts() {
  const { data, error, reload } = useApiQuery<TopUpRecord[]>("/billing/wallet/receipts");
  const invoices = useApiQuery<WalletInvoiceRecord[]>("/billing/wallet/invoices");
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (data?.length === 0) return <EmptyState icon={FileText} title="No receipts yet" description="Each time money is added, its receipt appears here." />;
  return (
    <div className="flex flex-col gap-4">
      <Skullet data={data} sample={SAMPLE_RECEIPTS} id="wallet-receipts" label="Loading receipts">
        {(receipts) => (
          <Card>
            <CardHeader>
              <CardTitle>Receipts</CardTitle>
            </CardHeader>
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
                  {receipts.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-medium">{r.receiptNumber}</TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{r.paidAt && date(r.paidAt)}</TableCell>
                      <TableCell className="text-right tabular-nums">{rupees(r.amountPaise / 100)}</TableCell>
                      <TableCell className="text-right tabular-nums">{rupees((r.totalPaise - r.amountPaise) / 100)}</TableCell>
                      <TableCell className="text-right tabular-nums">{rupees(r.totalPaise / 100)}</TableCell>
                      <TableCell>
                        <Button variant="ghost" size="sm" onClick={() => openPage(receiptHtml(r))} aria-label={`Open receipt ${r.receiptNumber}`}>
                          Open
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </Skullet>
      {invoices.error && <ErrorState message={invoices.error.message} onRetry={invoices.reload} />}
      {invoices.data && invoices.data.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Monthly tax invoices</CardTitle>
            <CardDescription>What you used each month, with the GST you paid when you added the money.</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Invoice</TableHead>
                  <TableHead>Month</TableHead>
                  <TableHead className="text-right">Used</TableHead>
                  <TableHead className="text-right">GST</TableHead>
                  <TableHead className="w-24">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoices.data.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell className="font-medium">{i.number}</TableCell>
                    <TableCell className="text-muted-foreground">{invoiceMonth(i.month)}</TableCell>
                    <TableCell className="text-right tabular-nums">{rupees(i.taxablePaise / 100)}</TableCell>
                    <TableCell className="text-right tabular-nums">{rupees((i.tax.cgstPaise + i.tax.sgstPaise + i.tax.igstPaise) / 100)}</TableCell>
                    <TableCell>
                      <Button variant="ghost" size="sm" onClick={() => openPage(invoiceHtml(i))} aria-label={`Open invoice ${i.number}`}>
                        Open
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
