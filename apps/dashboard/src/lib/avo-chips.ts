/** Starter requests shown when Avo opens in the employee editor. */
export function avoChips(ctx: { hasFailures: boolean; language: string }): string[] {
  return [
    ...(ctx.hasFailures ? ["Fix the latest failures"] : []),
    "Shorter replies",
    "Sound friendlier",
    ...(ctx.language.startsWith("en") ? ["Add Hindi + English"] : []),
  ];
}
