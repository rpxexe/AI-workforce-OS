-- Replaced by (organizationId, createdAt, id), which serves the same lookups. Alone in its file
-- for CONCURRENTLY: no lock on writes while it is dropped.
DROP INDEX CONCURRENTLY IF EXISTS "ProviderAuditLog_organizationId_createdAt_idx";
