import type { MarketplaceVersion, PublisherListing } from "@workforce/shared";

// Stand in for real listings so Skullet can draw skeletons the shape of the marketplace pages; never shown as data.
export const SAMPLE_VERSION: MarketplaceVersion = {
  id: "sample",
  status: "APPROVED",
  findings: [],
  reviewNotes: null,
  reviewedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  name: "Sample template",
  description: "Answers common questions, books visits and hands over to a person when needed.",
  category: "support",
  industry: "general",
  version: "1.0.0",
  changelog: "First release.",
  capabilities: ["Answers common questions", "Books visits"],
  requiredIntegrations: [],
  requiredPermissions: [],
  configSchema: [],
  documentation: "",
  pricing: { model: "free", amount: 0, currency: "usd" },
  template: { role: "Receptionist", description: "", personality: "", systemInstructions: "", goals: [], language: "en", avatar: "bot" },
};
export const SAMPLE_PUBLISHED: PublisherListing = { id: "sample", status: "ACTIVE", suspendedReason: null, installs: 12, rating: 4.5, ratingCount: 3, versions: [SAMPLE_VERSION] };
