// Reading a lead sheet in the browser: the first sheet of an .xlsx, or a .csv, as rows of text cells.
import { parseCsv } from "@workforce/shared";

export { parseCsv };

export type ColumnMap = { phone?: number; name?: number; location?: number; budget?: number };
const HEADERS: [keyof ColumnMap, RegExp][] = [
  ["phone", /phone|mobile|number|contact|whatsapp|cell/],
  ["name", /name/],
  ["location", /location|city|area|locality|address/],
  ["budget", /budget|price|amount/],
];

/** Which column holds what, from the header row (case-insensitive); each column is used once, phone first. */
export function guessColumns(header: string[]): ColumnMap {
  const map: ColumnMap = {};
  const taken = new Set<number>();
  for (const [field, pattern] of HEADERS) {
    const index = header.findIndex((h, i) => !taken.has(i) && pattern.test(h.toLowerCase()));
    if (index >= 0) {
      map[field] = index;
      taken.add(index);
    }
  }
  return map;
}

/** The first sheet as text rows (numbers kept exactly as typed, never rounded); blank rows dropped. */
export async function readSheet(file: File): Promise<string[][]> {
  if (/\.csv$/i.test(file.name)) return parseCsv(await file.text());
  const { readSheet: readXlsx } = await import("read-excel-file/browser");
  const rows = await readXlsx(file, 1, { parseNumber: (raw: string) => raw });
  return rows
    .map((r) => r.map((c) => (c === null ? "" : c instanceof Date ? c.toISOString().slice(0, 10) : String(c)).trim()))
    .filter((r) => r.some((c) => c !== ""));
}
