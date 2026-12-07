import type { MetadataRoute } from "next";

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, "");

/** Index the landing and status pages; keep crawlers out of the app, the platform area and sign-in. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/$", "/pricing", "/status"],
      disallow: ["/dashboard", "/create", "/platform", "/api", "/sign-in", "/sign-up", "/employees", "/conversations", "/customers", "/knowledge", "/settings"],
    },
    sitemap: `${SITE}/sitemap.xml`,
  };
}
