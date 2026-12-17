import { GST_RATE, GST_SAC, GST_STATES, type TopUpRecord } from "@workforce/shared";

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A receipt as a page of its own, to print or save as PDF. With GST it is the receipt voucher for an advance. */
export function receiptHtml(r: TopUpRecord): string {
  const row = (label: string, paise: number) => `<tr><td>${label}</td><td class="n">${rupees(paise / 100)}</td></tr>`;
  const party = (title: string, p: TopUpRecord["customer"]) =>
    p ? `<div><h2>${title}</h2><p><b>${escape(p.name)}</b><br>${escape(p.address)}<br>${GST_STATES[p.state] ?? ""} (${escape(p.state)})${p.gstin ? `<br>GSTIN ${escape(p.gstin)}` : ""}</p></div>` : "";
  const half = (GST_RATE * 100) / 2;
  const tax = r.tax && (r.tax.igstPaise > 0 ? row(`IGST ${GST_RATE * 100}%`, r.tax.igstPaise) : row(`CGST ${half}%`, r.tax.cgstPaise) + row(`SGST ${half}%`, r.tax.sgstPaise));
  const title = r.tax ? "Receipt voucher" : "Payment receipt";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title} ${escape(r.receiptNumber ?? "")}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:680px;margin:40px auto;padding:0 16px;color:#18181b}h1{font-size:22px}h2{font-size:12px;color:#71717a;margin:0}
.p{display:flex;gap:40px;margin:24px 0}.p div{flex:1}table{width:100%;border-collapse:collapse}td{padding:8px 0;border-top:1px solid #e4e4e7}.n{text-align:right;font-variant-numeric:tabular-nums}.t td{font-weight:700}</style></head><body>
<h1>${title}</h1>
<p>Number ${escape(r.receiptNumber ?? "")}<br>Date ${r.paidAt ? new Date(r.paidAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }) : ""}<br>Razorpay payment ${escape(r.paymentId ?? "")}</p>
<div class="p">${party("From", r.supplier)}${party("To", r.customer)}</div>
<table>${row(r.tax ? `Advance for AI software services (SAC ${GST_SAC})` : "Money added to the wallet", r.amountPaise)}${tax ?? ""}<tr class="t"><td>Total paid</td><td class="n">${rupees(r.totalPaise / 100)}</td></tr></table>
${r.tax && r.customer ? `<p>Place of supply: ${GST_STATES[r.customer.state] ?? ""} (${escape(r.customer.state)}). Reverse charge: No.</p>` : ""}
</body></html>`;
}
