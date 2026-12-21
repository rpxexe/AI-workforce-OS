import { GST_RATE, GST_SAC, GST_STATES, type TopUpRecord, type WalletInvoiceRecord } from "@workforce/shared";

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Formats amounts kept in dollars: as rupees at `usdToInr` with a wallet, else as dollars. */
export const moneyIn = (usdToInr: number | null | undefined) => (usd: number) =>
  usdToInr ? rupees(usd * usdToInr) : `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
export const invoiceMonth = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

const row = (label: string, paise: number) => `<tr><td>${label}</td><td class="n">${rupees(paise / 100)}</td></tr>`;
const party = (title: string, p: TopUpRecord["customer"]) =>
  p ? `<div><h2>${title}</h2><p><b>${escape(p.name)}</b><br>${escape(p.address)}<br>${GST_STATES[p.state] ?? ""} (${escape(p.state)})${p.gstin ? `<br>GSTIN ${escape(p.gstin)}` : ""}</p></div>` : "";
const half = (GST_RATE * 100) / 2;
const taxRows = (t: NonNullable<TopUpRecord["tax"]>) =>
  t.igstPaise > 0 ? row(`IGST ${GST_RATE * 100}%`, t.igstPaise) : row(`CGST ${half}%`, t.cgstPaise) + row(`SGST ${half}%`, t.sgstPaise);
const supplyLine = (state: string) => `<p>Place of supply: ${GST_STATES[state] ?? ""} (${escape(state)}). Reverse charge: No.</p>`;
const page = (title: string, number: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title} ${escape(number)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:680px;margin:40px auto;padding:0 16px;color:#18181b}h1{font-size:22px}h2{font-size:12px;color:#71717a;margin:0}
.p{display:flex;gap:40px;margin:24px 0}.p div{flex:1}table{width:100%;border-collapse:collapse}td{padding:8px 0;border-top:1px solid #e4e4e7}.n{text-align:right;font-variant-numeric:tabular-nums}.t td{font-weight:700}</style></head><body>
<h1>${title}</h1>
${body}
</body></html>`;

/** The tax invoice for a month's use. Its GST was collected with the receipt vouchers it names, so nothing is due. */
export function invoiceHtml(i: WalletInvoiceRecord): string {
  const total = i.taxablePaise + i.tax.cgstPaise + i.tax.sgstPaise + i.tax.igstPaise;
  return page(
    "Tax invoice",
    i.number,
    `<p>Number ${escape(i.number)}<br>Date ${day(i.createdAt)}<br>For ${invoiceMonth(i.month)}</p>
<div class="p">${party("From", i.supplier)}${party("To", i.customer)}</div>
<table>${row(`AI software services used (SAC ${GST_SAC})`, i.taxablePaise)}${taxRows(i.tax)}<tr class="t"><td>Total</td><td class="n">${rupees(total / 100)}</td></tr>${row("Paid in advance", -total)}<tr class="t"><td>Due</td><td class="n">${rupees(0)}</td></tr></table>
<p>Advances used, before GST: ${i.vouchers.map((v) => `${escape(v.receiptNumber)} (${rupees(v.amountPaise / 100)})`).join(", ")}</p>
${supplyLine(i.customer.state)}`,
  );
}

/** A receipt as a page of its own, to print or save as PDF. With GST it is the receipt voucher for an advance. */
export function receiptHtml(r: TopUpRecord): string {
  const title = r.tax ? "Receipt voucher" : "Payment receipt";
  return page(
    title,
    r.receiptNumber ?? "",
    `<p>Number ${escape(r.receiptNumber ?? "")}<br>Date ${r.paidAt ? day(r.paidAt) : ""}<br>Razorpay payment ${escape(r.paymentId ?? "")}</p>
<div class="p">${party("From", r.supplier)}${party("To", r.customer)}</div>
<table>${row(r.tax ? `Advance for AI software services (SAC ${GST_SAC})` : "Money added to the wallet", r.amountPaise)}${r.tax ? taxRows(r.tax) : ""}<tr class="t"><td>Total paid</td><td class="n">${rupees(r.totalPaise / 100)}</td></tr></table>
${r.tax && r.customer ? supplyLine(r.customer.state) : ""}`,
  );
}
