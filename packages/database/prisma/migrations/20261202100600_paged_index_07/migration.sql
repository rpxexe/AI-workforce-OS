-- Alone in its file: CONCURRENTLY cannot run inside a transaction, and one statement is sent as one.
-- Improvements page newest first; the id breaks ties within the index.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ImprovementSuggestion_org_ws_createdAt_id_idx" ON "ImprovementSuggestion"("organizationId", "workspaceId", "createdAt", "id");
