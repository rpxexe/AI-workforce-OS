-- Alone in its file: CONCURRENTLY cannot run inside a transaction, and one statement is sent as one.
-- Provider activity pages newest first; the id breaks ties within the index.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProviderAuditLog_organizationId_createdAt_id_idx" ON "ProviderAuditLog"("organizationId", "createdAt", "id");
