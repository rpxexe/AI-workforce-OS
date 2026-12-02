import { Channels } from "@/components/marketing/channels";
import { Features } from "@/components/marketing/features";
import { Hero } from "@/components/marketing/hero";

// Signed-in visitors are redirected to /dashboard in proxy.ts, so this page stays static.
export default function LandingPage() {
  return (
    <>
      <Hero />
      <Channels />
      <Features />
    </>
  );
}
