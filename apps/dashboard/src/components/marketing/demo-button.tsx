import Link from "next/link";
import { Button } from "@/components/ui/button";

/** Book a demo: opens the /demo page and its booking form. */
export function DemoButton({ variant = "outline", size, className }: Pick<React.ComponentProps<typeof Button>, "variant" | "size" | "className">) {
  return (
    <Button variant={variant} size={size} className={className} asChild>
      <Link href="/demo">Book a demo</Link>
    </Button>
  );
}
