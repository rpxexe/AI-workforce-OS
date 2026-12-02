-- Alone in its file: CONCURRENTLY cannot run inside a transaction, and one statement is sent as one.
-- AI calls page newest first; the id breaks ties within the index.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AiUsage_organizationId_providerType_createdAt_id_idx" ON "AiUsage"("organizationId", "providerType", "createdAt", "id");
