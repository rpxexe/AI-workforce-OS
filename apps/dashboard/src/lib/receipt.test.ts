import assert from "node:assert/strict";
import { test } from "node:test";
import type { TopUpRecord, WalletInvoiceRecord } from "@workforce/shared";
import { invoiceHtml, moneyIn, receiptHtml } from "./receipt.ts";

const plain: TopUpRecord = { id: "t", receiptNumber: "R2627-000001", amountPaise: 100_000, tax: null, totalPaise: 100_000, paymentId: "pay_1", supplier: null, customer: null, paidAt: "2026-12-17T10:00:00.000Z" };

test("receiptHtml: plain without GST; with it, a voucher with both parties and the right tax lines, names escaped", () => {
  assert.match(receiptHtml(plain), /Payment receipt/);
  assert.doesNotMatch(receiptHtml(plain), /GST|undefined|null/);
  const party = { address: "1 Road", state: "27", gstin: "27AAPFU0939F1ZV" };
  const gst = { ...plain, totalPaise: 118_000, supplier: { name: "Us", ...party }, customer: { name: "<b>Evil</b>", ...party, gstin: null } };
  const same = receiptHtml({ ...gst, tax: { cgstPaise: 9_000, sgstPaise: 9_000, igstPaise: 0 } });
  assert.match(same, /Receipt voucher/);
  assert.match(same, /CGST 9%.*₹90\.00.*SGST 9%.*₹90\.00/);
  assert.match(same, /₹1,180\.00/);
  assert.match(same, /Maharashtra/);
  assert.ok(!same.includes("<b>Evil"));
  assert.match(receiptHtml({ ...gst, tax: { cgstPaise: 0, sgstPaise: 0, igstPaise: 18_000 } }), /IGST 18%/);
});

test("invoiceHtml: the month in India, the tax, what paid for it, and nothing due", () => {
  const party = { name: "Us & Co", address: "1 Road", state: "27", gstin: "27AAPFU0939F1ZV" };
  const i: WalletInvoiceRecord = { id: "i", number: "T2627-000001", month: "2026-04-30T18:30:00.000Z", supplier: party, customer: { ...party, gstin: null }, taxablePaise: 100_000, tax: { cgstPaise: 9_000, sgstPaise: 9_000, igstPaise: 0 }, vouchers: [{ receiptNumber: "R2627-000001", amountPaise: 100_000 }], createdAt: "2026-05-31T19:00:00.000Z" };
  const html = invoiceHtml(i);
  assert.match(html, /For May 2026/);
  assert.match(html, /Date 1 June 2026/);
  assert.match(html, /₹1,180\.00.*Due<\/td><td class="n">₹0\.00/);
  assert.match(html, /R2627-000001 \(₹1,000\.00\)/);
  assert.ok(!html.includes("Us & Co"));
});

test("moneyIn: rupees with a wallet, else dollars", () => {
  assert.equal(moneyIn(88)(1.5), "₹132.00");
  assert.equal(moneyIn(null)(1.5), "$1.50");
});
