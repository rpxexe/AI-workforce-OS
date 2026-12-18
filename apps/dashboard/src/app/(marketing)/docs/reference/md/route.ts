import { API_URL } from "@/components/docs/docs-header";
import { apiReference, referenceMarkdown } from "@/lib/api-reference";

// The reference as Markdown, for "View as Markdown" and AI assistants.
export const GET = () => new Response(referenceMarkdown(apiReference(API_URL), API_URL), { headers: { "content-type": "text/markdown; charset=utf-8" } });
