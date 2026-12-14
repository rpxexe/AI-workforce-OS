export type Mapping = { column: string } | { text: string };

/** The template body with each {{n}} replaced by mapping[n-1]: a row's column or fixed text. Unfilled placeholders stay visible. */
export function fillPreview(body: string, mapping: Mapping[], row: Record<string, string>): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n: string) => {
    const m = mapping[Number(n) - 1];
    const value = !m ? undefined : "text" in m ? m.text : row[m.column];
    return value ? value : whole;
  });
}
