-- Alone in its file: CONCURRENTLY cannot run inside a transaction, and one statement is sent as one.
-- Inbox search on the conversation title. Postgres keeps it up to date on every insert and update.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Conversation_title_trgm_idx" ON "Conversation" USING GIN ("title" gin_trgm_ops);
