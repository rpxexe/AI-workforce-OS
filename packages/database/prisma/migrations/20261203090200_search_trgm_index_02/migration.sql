-- Alone in its file: CONCURRENTLY cannot run inside a transaction, and one statement is sent as one.
-- Inbox search on the customer's id (email, phone, visitor id).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Customer_externalId_trgm_idx" ON "Customer" USING GIN ("externalId" gin_trgm_ops);
