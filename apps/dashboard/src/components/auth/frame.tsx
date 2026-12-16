import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";

/** The blurred blobs behind the sign-in card: theme chart colours, so they follow light and dark mode. */
const BLOBS = [
  "-top-1/4 -left-1/4 size-[60vmax] bg-chart-1",
  "-right-1/4 -bottom-1/3 size-[55vmax] bg-chart-2 [animation-delay:-7s]",
  "top-1/3 left-1/2 size-[40vmax] bg-chart-3 [animation-delay:-14s]",
  "-bottom-1/4 left-0 size-[35vmax] bg-chart-5 [animation-delay:-4s]",
];

/** Customer and platform sign-in look the same: a rounded card over a slowly drifting gradient mesh. `below` goes under the card. */
export function AuthFrame({ brand, below, children }: { brand: ReactNode; below?: ReactNode; children: ReactNode }) {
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

      <div className="flex w-full max-w-[30rem] flex-col gap-5">
        <Card className="gap-0 rounded-3xl border-border/60 bg-background/90 py-0 shadow-2xl backdrop-blur-xl">
          <CardContent className="flex flex-col gap-6 p-7 md:p-9 [@media(max-height:800px)]:gap-4 [@media(max-height:800px)]:md:p-7">
            {brand}
            {children}
          </CardContent>
        </Card>
        {below}
      </div>
    </main>
  );
}
