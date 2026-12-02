-- Alone in its file: CONCURRENTLY cannot run inside a transaction, and one statement is sent as one.
-- The channel log is one employee's: pages read only that employee's messages.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ChannelMessage_org_ws_employee_createdAt_id_idx" ON "ChannelMessage"("organizationId", "workspaceId", "employeeId", "createdAt", "id");
