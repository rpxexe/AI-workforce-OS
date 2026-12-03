-- AlterTable
ALTER TABLE "CalendarEvent" ADD COLUMN     "reminderAt" TIMESTAMP(3),
ADD COLUMN     "reminderSentAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "CalendarEvent_reminderAt_idx" ON "CalendarEvent"("reminderAt");
