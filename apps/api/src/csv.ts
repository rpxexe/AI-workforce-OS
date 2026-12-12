/** Quoted CSV, with formula-looking cells prefixed by ' so spreadsheets do not run them. */
const cell = (v: unknown) => {
  const t = v === null || v === undefined ? "" : String(v);
  return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replaceAll('"', '""')}"`;
};

export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
