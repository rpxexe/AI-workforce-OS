-- Alone in its file: CONCURRENTLY cannot run inside a transaction, and one statement is sent as one.
-- Marketplace activity pages newest first; the id breaks ties within the index.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MarketplaceAuditLog_organizationId_createdAt_id_idx" ON "MarketplaceAuditLog"("organizationId", "createdAt", "id");
