import assert from "node:assert/strict";
import { test } from "node:test";
import { guessColumns, parseCsv } from "./sheet-import.ts";

test("parseCsv handles quotes, CRLF, BOM and blank lines", () => {
  assert.deepEqual(parseCsv('﻿name,phone,location\r\n"Rishabh",9876543210,"Andheri, Mumbai"\r\n\r\nPriya,+919812345678,Pune\n'), [
    ["name", "phone", "location"],
    ["Rishabh", "9876543210", "Andheri, Mumbai"],
    ["Priya", "+919812345678", "Pune"],
  ]);
  assert.deepEqual(parseCsv('a,"say ""hi"""\n'), [["a", 'say "hi"']]);
  assert.deepEqual(parseCsv('a,"two\nlines"'), [["a", "two\nlines"]]);
  assert.deepEqual(parseCsv(""), []);
});

test("guessColumns maps common headers", () => {
  assert.deepEqual(guessColumns(["Customer Name", "Mobile No", "City", "Budget (INR)"]), { name: 0, phone: 1, location: 2, budget: 3 });
  assert.deepEqual(guessColumns(["Phone Number", "Area", "Notes"]), { phone: 0, location: 1 });
  assert.deepEqual(guessColumns(["foo", "bar"]), {});
});
