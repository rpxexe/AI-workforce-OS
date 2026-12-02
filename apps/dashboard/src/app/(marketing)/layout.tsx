import { SiteFooter } from "@/components/marketing/site-footer";
import { SiteHeader } from "@/components/marketing/site-header";
import { SmoothScroll } from "@/components/marketing/smooth-scroll";

// Public pages (landing, status): own header and footer, no AppShell. GSAP and Lenis load only under this layout.
export default function MarketingLayout({ children }: LayoutProps<"/">) {
  return (
    <SmoothScroll>
      {/* Same type as the dashboard (Geist); selection themed from the palette. */}
      <div className="flex flex-1 flex-col selection:bg-foreground selection:text-background">
        <SiteHeader />
        <main className="flex-1">{children}</main>
        <SiteFooter />
      </div>
    </SmoothScroll>
  );
}
