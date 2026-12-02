-- Alone in its file: CONCURRENTLY cannot run inside a transaction, and one statement is sent as one.
-- Ledger entries of one kind page newest first.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "UsageEvent_organizationId_kind_occurredAt_id_idx" ON "UsageEvent"("organizationId", "kind", "occurredAt", "id");
