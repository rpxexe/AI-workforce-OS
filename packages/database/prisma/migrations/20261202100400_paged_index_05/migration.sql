-- Alone in its file: CONCURRENTLY cannot run inside a transaction, and one statement is sent as one.
-- The channel log pages newest first; the id breaks ties within the index.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ChannelMessage_organizationId_workspaceId_createdAt_id_idx" ON "ChannelMessage"("organizationId", "workspaceId", "createdAt", "id");
