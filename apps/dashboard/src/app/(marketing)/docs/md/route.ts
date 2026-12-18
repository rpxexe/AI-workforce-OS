import { API_URL } from "@/components/docs/docs-header";
import { apiGuide, guideMarkdown } from "@/lib/api-docs";

// The guide as Markdown, for "View as Markdown" and AI assistants.
export const GET = () => new Response(guideMarkdown(apiGuide(API_URL)), { headers: { "content-type": "text/markdown; charset=utf-8" } });
