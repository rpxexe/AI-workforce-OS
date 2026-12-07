/** "@name" or "/name" being typed in the describe box: what follows the trigger, and where the trigger is. */
export type Token = { kind: "@" | "/"; query: string; start: number };

/** The @ or / token that ends at the caret, if one is being typed (start of the box or after a space; not in emails or URLs). */
export function tokenAt(text: string, caret: number): Token | null {
  const m = /(^|\s)([@/])([^\s@/]*)$/.exec(text.slice(0, caret));
  return m ? { kind: m[2] as "@" | "/", query: m[3]!, start: caret - m[3]!.length - 1 } : null;
}
