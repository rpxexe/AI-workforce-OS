// Prints the developer guide and the endpoint reference as JSON, for scripts/api-docs-docx.py (the Word document).
// Run from apps/dashboard: node scripts/export-api-docs.mts > docs.json
import { apiGuide } from "../src/lib/api-docs.ts";
import { apiReference } from "../src/lib/api-reference.ts";

process.stdout.write(JSON.stringify({ guide: apiGuide(), reference: apiReference() }));
