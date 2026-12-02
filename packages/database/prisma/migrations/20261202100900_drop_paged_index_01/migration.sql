-- Replaced by (organizationId, providerType, createdAt, id), which serves the same lookups. Alone in its file
-- for CONCURRENTLY: no lock on writes while it is dropped.
DROP INDEX CONCURRENTLY IF EXISTS "AiUsage_organizationId_providerType_createdAt_idx";
