import type { Metadata } from "next";
import { ThemeProvider } from "next-themes";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Suspense } from "react";
import { AutoTheme } from "@/components/auto-theme";
import { Toaster } from "@/components/ui/sonner";
import { autoThemeScript } from "@/lib/auto-theme";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const jetbrainsMono = JetBrains_Mono({ variable: "--font-jetbrains-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  // Absolute URLs for Open Graph images, canonical links and the sitemap; the public address of the landing page.
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  title: "Avoxbot",
  description: "Build, deploy and manage AI employees",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // next-themes sets the theme class on <html> before hydration, so React must not compare it.
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        {/* Before next-themes' script: picks light or dark from the visitor's clock (lib/auto-theme.ts). */}
        <script dangerouslySetInnerHTML={{ __html: autoThemeScript }} />
      </head>
      <body className="flex min-h-full flex-col">
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange>
          <AutoTheme />
          {/* Clerk is provided by the app, auth and platform layouts only (AuthProvider), so the public landing and
              status pages never load Clerk's script. Layouts that read the request need this Suspense with cacheComponents. */}
          <Suspense>{children}</Suspense>
          {/* Every action's result (success, error, loading) is announced here; see `toast` in lib/api.ts. */}
          <Toaster position="bottom-right" closeButton />
        </ThemeProvider>
      </body>
    </html>
  );
}
