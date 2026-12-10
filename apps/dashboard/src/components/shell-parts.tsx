"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { chooseTheme } from "@/lib/auto-theme";
import { Button } from "@/components/ui/button";

// Shared by the organization app shell and the platform shell, so both frames look the same.

// Active item is a soft primary tint in light mode (solid primary is kept for the Quick create button) and a gray fill in dark mode.
export const NAV_ITEM_CLASS =
  "h-8 font-medium data-[active=true]:bg-primary/10 data-[active=true]:text-primary data-[active=true]:hover:bg-primary/15 data-[active=true]:hover:text-primary dark:data-[active=true]:bg-sidebar-accent dark:data-[active=true]:text-sidebar-accent-foreground dark:data-[active=true]:hover:bg-sidebar-accent";

/** One click flips light and dark. The label is fixed: resolvedTheme is unknown on the server, so a label built from it would not hydrate. */
export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === "dark";

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => chooseTheme(setTheme, dark ? "light" : "dark")}
      aria-label="Toggle light and dark mode"
      className="[&_svg]:transition-transform hover:[&_svg]:rotate-12"
    >
      {/* Picked by the html class, not by `resolvedTheme`, so the server render already shows the right icon. */}
      <Moon className="dark:hidden" aria-hidden />
      <Sun className="hidden dark:block" aria-hidden />
    </Button>
  );
}
