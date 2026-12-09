-- DropIndex
DROP INDEX "DemoRequest_startsAt_key";

-- CreateIndex
CREATE INDEX "DemoRequest_startsAt_idx" ON "DemoRequest"("startsAt");
