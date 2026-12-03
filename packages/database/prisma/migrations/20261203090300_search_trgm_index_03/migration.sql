-- Alone in its file: CONCURRENTLY cannot run inside a transaction, and one statement is sent as one.
-- Inbox search on the customer's name.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "CustomerProfile_name_trgm_idx" ON "CustomerProfile" USING GIN ("name" gin_trgm_ops);
