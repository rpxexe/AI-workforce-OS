-- Alone in its file: CONCURRENTLY cannot run inside a transaction, and one statement is sent as one.
-- The Failed filter on AI calls reads only failures.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AiUsage_organizationId_providerType_success_createdAt_id_idx" ON "AiUsage"("organizationId", "providerType", "success", "createdAt", "id");
