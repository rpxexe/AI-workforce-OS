-- Alone in its file: CONCURRENTLY cannot run inside a transaction, and one statement is sent as one.
-- Ledger entries page newest first; the id breaks ties within the index.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "UsageEvent_organizationId_occurredAt_id_idx" ON "UsageEvent"("organizationId", "occurredAt", "id");
