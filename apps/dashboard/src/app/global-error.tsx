"use client"; // Error boundaries must be Client Components.

import { useEffect, useLayoutEffect } from "react";
import { ErrorState } from "@/components/states";
import "./globals.css";

/**
 * global-error replaces the root layout, so next-themes is not running: read its saved choice directly. Applied in a layout
 * effect (before paint), not an inline <script>: this page renders on the client after a crash, where React never runs scripts.
 */
function applyTheme() {
  try {
    const t = localStorage.getItem("theme");
    const dark = t === "dark" || ((!t || t === "system") && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
  } catch {
    // storage blocked: keep the light default
  }
}

/** Last resort when the root layout itself fails. It renders its own document. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useLayoutEffect(applyTheme, []);
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <title>Something went wrong · Avoxbot</title>
      </head>
      <body className="flex min-h-svh items-center justify-center bg-background p-4 font-sans text-foreground antialiased">
        <main className="w-full max-w-md">
          <ErrorState message="The app failed to load. Try again, or reload the page." onRetry={retry} />
        </main>
      </body>
    </html>
  );
}
