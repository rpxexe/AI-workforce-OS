import type { MetadataRoute } from "next";

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, "");

/** The public pages only; the app and the platform area are behind sign-in. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE}/pricing`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE}/use-cases`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE}/demo`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE}/status`, changeFrequency: "always", priority: 0.5 },
  ];
}
