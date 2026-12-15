/** Tags typed as "Sales, VIP": trimmed, lower case, without blanks or repeats (the API checks the limits). */
export const parseTags = (text: string): string[] => [...new Set(text.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))];

/** Every tag used by these employees, once each, alphabetically. */
export const distinctTags = (rows: { tags: string[] }[]): string[] => [...new Set(rows.flatMap((r) => r.tags))].sort();
