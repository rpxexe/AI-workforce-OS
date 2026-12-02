-- Replaced by (organizationId, kind, occurredAt, id), which serves the same lookups. Alone in its file
-- for CONCURRENTLY: no lock on writes while it is dropped.
DROP INDEX CONCURRENTLY IF EXISTS "UsageEvent_organizationId_kind_occurredAt_idx";
