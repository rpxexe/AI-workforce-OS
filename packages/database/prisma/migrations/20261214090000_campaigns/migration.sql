-- Campaigns (Phase E): retry ladder, lead-status retries, number caps, budget, sheet columns as variables, invalid numbers.
ALTER TABLE "CallList" ADD COLUMN "retryMinutes" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN "retryNoConversation" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "bestTimeRetry" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "rescheduleCallbacks" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "dailyCapPerNumber" INTEGER,
  ADD COLUMN "maxInFlight" INTEGER,
  ADD COLUMN "budgetUsd" DOUBLE PRECISION;

ALTER TABLE "CallListEntry" ADD COLUMN "data" JSONB,
  ADD COLUMN "rescheduled" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "InvalidNumber" (
    "organizationId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "callId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InvalidNumber_pkey" PRIMARY KEY ("organizationId","phone")
);
