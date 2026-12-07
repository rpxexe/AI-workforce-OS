import { ClerkProvider } from "@clerk/nextjs";

// Clerk components read the shadcn tokens, so they follow light and dark mode with the rest of the app.
const clerkAppearance = {
  variables: {
    colorPrimary: "var(--primary)",
    colorPrimaryForeground: "var(--primary-foreground)",
    colorBackground: "var(--popover)",
    colorForeground: "var(--popover-foreground)",
    colorMuted: "var(--muted)",
    colorMutedForeground: "var(--muted-foreground)",
    colorNeutral: "var(--foreground)",
    colorInput: "var(--background)",
    colorInputForeground: "var(--foreground)",
    colorBorder: "var(--border)",
    colorRing: "var(--ring)",
    colorDanger: "var(--destructive)",
    // Capped: Clerk scales this up for its cards and modals, and the theme's large radius made them balloon and misalign.
    borderRadius: "min(var(--radius), 0.75rem)",
    fontFamily: "var(--font-sans)",
  },
};

/** Clerk for the signed-in areas (app, sign-in/up, platform). Not in the root layout: marketing pages must not load it. */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  return (
    <ClerkProvider signInUrl="/sign-in" signUpUrl="/sign-up" appearance={clerkAppearance}>
      {children}
    </ClerkProvider>
  );
}
