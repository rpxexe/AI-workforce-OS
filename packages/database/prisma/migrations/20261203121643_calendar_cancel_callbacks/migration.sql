-- AlterTable
ALTER TABLE "CalendarEvent" ADD COLUMN     "callbackCallId" TEXT,
ADD COLUMN     "callbackPhone" TEXT,
ADD COLUMN     "callbackStatus" TEXT,
ADD COLUMN     "canceledAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "CalendarEvent_callbackStatus_startsAt_idx" ON "CalendarEvent"("callbackStatus", "startsAt");
