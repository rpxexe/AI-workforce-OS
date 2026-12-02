/** Numbered monospace eyebrow: "01 — Channels". */
export function SectionLabel({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <p data-reveal className="font-mono text-sm text-muted-foreground">
      <span className="text-foreground">{String(n).padStart(2, "0")}</span> — {children}
    </p>
  );
}
