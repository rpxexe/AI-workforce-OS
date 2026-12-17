import assert from "node:assert/strict";
import { test } from "node:test";
import type { TopUpRecord } from "@workforce/shared";
import { receiptHtml } from "./receipt.ts";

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
