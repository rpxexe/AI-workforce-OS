import type { KnowledgeKind } from "@workforce/shared";
import { unzipSync } from "fflate";
import mammoth from "mammoth";
import readXlsxFile from "read-excel-file/node";
import { tmpdir } from "node:os";
import { createWorker, type Worker } from "tesseract.js";
import { extractImages, extractText, getDocumentProxy } from "unpdf";

/** A stretch of a document's text. `header` (CSV column names) is repeated on every chunk cut from it. */
export type Section = { text: string; page?: number; header?: string };

/** UTF-8 text, without the byte-order mark some editors put first. */
const decode = (bytes: Uint8Array) => {
  const text = new TextDecoder("utf-8").decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", nbsp: " " };
const decodeEntities = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (whole, name: string) => {
    // Past U+10FFFF there is no character: keep the text as written.
    const char = (code: number) => (code <= 0x10ffff ? String.fromCodePoint(code) : whole);
    if (name.startsWith("#x") || name.startsWith("#X")) return char(parseInt(name.slice(2), 16));
    if (name.startsWith("#") && name !== "#39") return char(Number(name.slice(1)));
    return ENTITIES[name.toLowerCase()] ?? whole;
  });

/** Visible text of an HTML page: scripts, styles and comments dropped, block elements on their own lines. */
export function htmlText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|section|article|header|footer|li|ul|ol|tr|table|h[1-6]|blockquote|pre)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(text)
    .split("\n")
    .map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/** A CSV-style line: cells joined by commas, quoted when they hold a comma, quote or line break. */
const csvLine = (cells: unknown[]) =>
  cells
    .map((c) => (c === null || c === undefined ? "" : c instanceof Date ? c.toISOString().slice(0, 10) : String(c)))
    .map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c))
    .join(",");

/** Text of a PowerPoint slide part: runs joined within a paragraph, paragraphs on their own lines. */
const slideText = (xml: string) =>
  [...xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)]
    .map(([, paragraph]) => decodeEntities([...paragraph!.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map(([, t]) => t).join("")).trim())
    .filter(Boolean)
    .join("\n");

const unreadable = (what: string) => new Error(`This file could not be read as ${what}`);

/** Office files are zips: a small upload can unpack to gigabytes (a zip bomb), so the unpacked size is capped. */
const MAX_UNPACKED = 50 * 1024 * 1024;
/**
 * Refuses a zip whose entries would unpack past MAX_UNPACKED, reading only its directory (nothing is unpacked).
 * shortcut: trusts the sizes the zip declares; fflate never unpacks past them, but read-excel-file's own unzip might,
 * so a hand-forged xlsx can still lie. Upgrade: unpack xlsx with fflate and parse the sheets ourselves.
 */
function checkUnpackedSize(bytes: Uint8Array, what: string) {
  let total = 0;
  try {
    unzipSync(bytes, {
      filter: (f) => {
        total += f.originalSize;
        return false;
      },
    });
  } catch {
    throw unreadable(what);
  }
  if (total > MAX_UNPACKED) throw new Error(`This file is too large once unpacked (over ${MAX_UNPACKED / 1024 / 1024} MB of content)`);
}

/** A PDF page with fewer letters than this is taken as scanned, and its images are read by OCR. */
const SCANNED_BELOW = 20;
/** OCR takes a second or more a page, so a long scanned file is read only this far. */
const OCR_PAGES = 100;
/** Images smaller than this (logos, icons) are not worth reading. */
const OCR_MIN_SIDE = 100;

/**
 * Reads the text of scanned pages from their images, top of the page first, filling in `text`.
 * shortcut: English only (Tesseract's eng data, fetched once from its CDN into the temp folder); add languages
 * (e.g. hin) when customers upload scans in them.
 */
async function ocrPages(pdf: Awaited<ReturnType<typeof getDocumentProxy>>, pages: Section[]) {
  let worker: Worker | undefined;
  try {
    for (const page of pages.slice(0, OCR_PAGES)) {
      const images = (await extractImages(pdf, page.page!, { format: "png" }))
        .filter((img) => img.width >= OCR_MIN_SIDE && img.height >= OCR_MIN_SIDE)
        // PDF space starts at the bottom left: the higher an image's top edge, the earlier it is read.
        .sort((a, b) => b.bounds.y + b.bounds.height - (a.bounds.y + a.bounds.height));
      const texts = [];
      for (const img of images) {
        worker ??= await createWorker("eng", undefined, { cachePath: tmpdir() });
        texts.push((await worker.recognize(Buffer.from(img.data))).data.text.trim());
      }
      page.text = texts.filter(Boolean).join("\n\n");
    }
  } finally {
    await worker?.terminate();
  }
}

/** Extracts the text of an uploaded file. Throws if the file cannot be read as its kind. */
export async function parseDocument(kind: KnowledgeKind, bytes: Uint8Array): Promise<Section[]> {
  switch (kind) {
    case "txt":
      return [{ text: decode(bytes) }];
    case "csv": {
      // Each row only makes sense next to the column names, so they travel with every chunk.
      const [header = "", ...rows] = decode(bytes).split(/\r?\n/);
      return [{ text: rows.join("\n"), header }];
    }
    case "docx": {
      const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
      return [{ text: value }];
    }
    case "md":
      return [{ text: decode(bytes) }];
    case "html":
      return [{ text: htmlText(decode(bytes)) }];
    case "xlsx": {
      let sheets: { sheet: string; data: unknown[][] }[];
      checkUnpackedSize(bytes, "an Excel file");
      try {
        sheets = await readXlsxFile(Buffer.from(bytes));
      } catch {
        throw unreadable("an Excel file");
      }
      // Like CSV, each sheet's first row (its column names) travels with every chunk cut from it.
      return sheets
        .filter((s) => s.data.length > 0)
        .map(({ sheet, data: [header = [], ...rows] }) => ({ text: [`Sheet: ${sheet}`, ...rows.map(csvLine)].join("\n"), header: csvLine(header) }));
    }
    case "pptx": {
      let files: Record<string, Uint8Array>;
      checkUnpackedSize(bytes, "a PowerPoint file");
      try {
        files = unzipSync(bytes, { filter: (f) => /^ppt\/slides\/slide\d+\.xml$/.test(f.name) });
      } catch {
        throw unreadable("a PowerPoint file");
      }
      const slides = Object.entries(files)
        .map(([name, data]) => ({ page: Number(/(\d+)\.xml$/.exec(name)![1]), text: slideText(decode(data)) }))
        .sort((a, b) => a.page - b.page);
      if (slides.length === 0) throw unreadable("a PowerPoint file");
      return slides.filter((s) => s.text);
    }
    case "pdf": {
      // unpdf takes ownership of the array it is given, so it gets a copy.
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      const { text } = await extractText(pdf, { mergePages: false });
      const pages: Section[] = text.map((pageText, i) => ({ text: pageText, page: i + 1 }));
      const scanned = pages.filter((p) => p.text.replace(/\s/g, "").length < SCANNED_BELOW);
      if (scanned.length > 0) await ocrPages(pdf, scanned);
      return pages;
    }
  }
}
