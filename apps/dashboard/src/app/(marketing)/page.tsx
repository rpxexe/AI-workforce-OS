import { Channels } from "@/components/marketing/channels";
import { Developers } from "@/components/marketing/developers";
import { Features } from "@/components/marketing/features";
import { FinalCta } from "@/components/marketing/final-cta";
import { Hero } from "@/components/marketing/hero";
import { Pricing } from "@/components/marketing/pricing";

// Signed-in visitors are redirected to /dashboard in proxy.ts, so this page stays static.
export default function LandingPage() {
  return (
    <>
      <Hero />
      <Channels />
      <Features />
      <Developers />
      <Pricing />
      <FinalCta />
    </>
  );
}
