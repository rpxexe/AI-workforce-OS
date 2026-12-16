import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/shell-parts";
import { Card, CardContent } from "@/components/ui/card";

/** The blurred blobs behind the sign-in card: theme chart colours, so they follow light and dark mode. */
const BLOBS = [
  "-top-1/4 -left-1/4 size-[60vmax] bg-chart-1",
  "-right-1/4 -bottom-1/3 size-[55vmax] bg-chart-2 [animation-delay:-7s]",
  "top-1/3 left-1/2 size-[40vmax] bg-chart-3 [animation-delay:-14s]",
  "-bottom-1/4 left-0 size-[35vmax] bg-chart-5 [animation-delay:-4s]",
];

/** The form itself: a solid panel inside the frame's glass card. */
export function AuthPanel({ children }: { children: ReactNode }) {
  return (
    <Card className="gap-0 rounded-[1.25rem] border-border/60 py-0 shadow-sm">
      <CardContent className="p-6 sm:p-8 [@media(max-height:800px)]:sm:p-6">{children}</CardContent>
    </Card>
  );
}

/** Under the panel, on the glass: where else to go. */
export function AuthFooter({ children }: { children: ReactNode }) {
  return <div className="px-4 pt-3.5 pb-2 text-center text-sm text-muted-foreground">{children}</div>;
}

/**
 * Customer and platform sign-in look the same: over a slowly drifting gradient mesh, a glass card carries the brand, the theme
 * button and the way to other pages, and holds the form on an AuthPanel.
 */
export function AuthFrame({ brand, children }: { brand: ReactNode; children: ReactNode }) {
  return (
    <main className="relative isolate flex min-h-svh flex-col items-center justify-center overflow-hidden bg-background p-4 md:p-6">
      {/* Decoration only: blurred blobs, drifting unless the viewer asked for reduced motion. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        {BLOBS.map((b) => (
          <div key={b} className={`absolute rounded-full opacity-35 blur-[100px] motion-safe:animate-drift dark:opacity-25 ${b}`} />
        ))}
        {/* A faint dot texture over the colour, so the large gradient does not look flat or band. */}
        <div className="absolute inset-0 bg-[radial-gradient(var(--foreground)_1px,transparent_1px)] [background-size:24px_24px] opacity-[0.04]" />
      </div>

      {/* The corners of card and panel share a centre: outer radius = inner radius + padding. */}
      <Card className="w-full max-w-[28rem] gap-0 rounded-[1.75rem] border-border/60 bg-card/70 p-2 shadow-2xl backdrop-blur-xl">
        <div className="flex items-center justify-between gap-4 py-2 pr-2 pl-4">
          {brand}
          <ThemeToggle />
        </div>
        {children}
      </Card>
    </main>
  );
}
