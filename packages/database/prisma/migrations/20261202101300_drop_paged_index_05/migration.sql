-- Replaced by (organizationId, workspaceId, createdAt, id), which serves the same lookups. Alone in its file
-- for CONCURRENTLY: no lock on writes while it is dropped.
DROP INDEX CONCURRENTLY IF EXISTS "ImprovementSuggestion_organizationId_workspaceId_createdAt_idx";
