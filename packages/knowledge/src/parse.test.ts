// No database: run with `node --test packages/knowledge/src/parse.test.ts`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { knowledgeKindOf } from "@workforce/shared";
import { strToU8, zipSync } from "fflate";
import { parseDocument } from "./parse.ts";

const utf8 = (text: string) => new TextEncoder().encode(text);

/** A minimal .xlsx: one worksheet per entry, cells as inline strings (numbers as numbers). */
function xlsx(sheets: Record<string, (string | number)[][]>): Uint8Array {
  const names = Object.keys(sheets);
  const col = (i: number) => String.fromCharCode(65 + i);
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
    ),
  };
  names.forEach((name, i) => {
    const rows = sheets[name]!.map(
      (row, r) =>
        `<row r="${r + 1}">${row
          .map((v, c) =>
            typeof v === "number" ? `<c r="${col(c)}${r + 1}"><v>${v}</v></c>` : `<c r="${col(c)}${r + 1}" t="inlineStr"><is><t>${v}</t></is></c>`,
          )
          .join("")}</row>`,
    );
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.join("")}</sheetData></worksheet>`,
    );
  });
  return zipSync(files);
}

/** A minimal .pptx: only the slide parts (that is all the parser reads). Each slide is a list of paragraphs. */
const pptx = (slides: Record<number, string[]>) =>
  zipSync(
    Object.fromEntries(
      Object.entries(slides).map(([n, paragraphs]) => [
        `ppt/slides/slide${n}.xml`,
        strToU8(
          `<?xml version="1.0"?><p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree><p:sp><p:txBody>${paragraphs
            .map((p) => `<a:p>${p.split(" ").map((w) => `<a:r><a:t>${w}</a:t></a:r>`).join("<a:r><a:t> </a:t></a:r>")}</a:p>`)
            .join("")}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
        ),
      ]),
    ),
  );

test("md keeps headings", async () => {
  const [section] = await parseDocument("md", utf8("# Pricing\n\nPro is ₹999 a month."));
  assert.match(section!.text, /# Pricing/);
  assert.match(section!.text, /Pro is ₹999 a month\./);
});

test("html drops script and style and decodes entities", async () => {
  const html = `<html><head><style>p{color:red}</style></head><body><h1>A &amp; B</h1><script>evil()</script><p>Hi<br>there&nbsp;&#8377;5</p></body></html>`;
  const [section] = await parseDocument("html", utf8(html));
  assert.equal(section!.text, "A & B\nHi\nthere ₹5");
});

test("xlsx gives one section per sheet with its header", async () => {
  const sections = await parseDocument("xlsx", xlsx({ Prices: [["Plan", "Price"], ["Pro", 999], ["Team", 2499]], Empty: [], Notes: [["Note"], ["Prices include GST"]] }));
  assert.equal(sections.length, 2);
  assert.equal(sections[0]!.header, "Plan,Price");
  assert.match(sections[0]!.text, /^Sheet: Prices\n/);
  assert.match(sections[0]!.text, /Pro,999/);
  assert.match(sections[1]!.text, /Prices include GST/);
});

test("pptx gives one section per slide with its number, in slide order", async () => {
  const sections = await parseDocument("pptx", pptx({ 10: ["Thanks"], 2: ["Pricing", "Pro is 999"], 1: ["Welcome to Acme"] }));
  assert.deepEqual(
    sections.map((s) => [s.page, s.text]),
    [
      [1, "Welcome to Acme"],
      [2, "Pricing\nPro is 999"],
      [10, "Thanks"],
    ],
  );
});

test("a corrupt xlsx or pptx fails with a readable error", async () => {
  await assert.rejects(parseDocument("xlsx", utf8("not a spreadsheet")), /could not be read as an Excel file/i);
  await assert.rejects(parseDocument("pptx", utf8("not a deck")), /could not be read as a PowerPoint file/i);
});

test("a zip that unpacks past the limit is refused before it is unpacked", async () => {
  // 60 MB of zeros compresses to about 60 KB: a small upload that would take the server's memory.
  const bomb = (name: string) => zipSync({ [name]: new Uint8Array(60 * 1024 * 1024) }, { level: 9 });
  await assert.rejects(parseDocument("pptx", bomb("ppt/slides/slide1.xml")), /too large once unpacked/i);
  await assert.rejects(parseDocument("xlsx", bomb("xl/worksheets/sheet1.xml")), /too large once unpacked/i);
});

test("the new extensions are recognized", () => {
  assert.equal(knowledgeKindOf("a.HTM"), "html");
  assert.equal(knowledgeKindOf("notes.markdown"), "md");
  assert.equal(knowledgeKindOf("readme.md"), "md");
  assert.equal(knowledgeKindOf("prices.xlsx"), "xlsx");
  assert.equal(knowledgeKindOf("deck.pptx"), "pptx");
});

test("an impossible numeric entity stays as text instead of failing the page", async () => {
  const [section] = await parseDocument("html", utf8("<p>a &#99999999; b &#xFFFFFFFF; c</p>"));
  assert.equal(section?.text, "a &#99999999; b &#xFFFFFFFF; c");
});

test("a scanned PDF (pages that are only images) is read by OCR, page by page", { timeout: 120_000 }, async () => {
  // Two pages, each one grayscale image of printed text and no text layer.
  const sections = await parseDocument("pdf", new Uint8Array(readFileSync(new URL("./scanned.pdf", import.meta.url))));
  assert.deepEqual(sections.map((s) => s.page), [1, 2]);
  assert.match(sections[0]!.text, /Gold plan costs 1299 rupees/);
  assert.match(sections[1]!.text, /Refunds are given within 7 days/);
});
