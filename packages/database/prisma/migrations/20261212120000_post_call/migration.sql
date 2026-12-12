-- AlterTable
ALTER TABLE "AIEmployeeVersion" ADD COLUMN     "postCall" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Call" ADD COLUMN     "analysisError" TEXT,
ADD COLUMN     "analyzedAt" TIMESTAMP(3),
ADD COLUMN     "leadStatus" TEXT,
ADD COLUMN     "postCall" JSONB,
ADD COLUMN     "postCallClaimedAt" TIMESTAMP(3),
ADD COLUMN     "sentiment" TEXT,
ADD COLUMN     "sentimentTrend" TEXT,
ADD COLUMN     "summary" TEXT,
ADD COLUMN     "variables" JSONB;

-- CreateTable
CREATE TABLE "CallDestination" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "encryptedSecret" TEXT,
    "filters" JSONB NOT NULL,
    "include" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CallDestination_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallDelivery" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "destinationId" TEXT NOT NULL,
    "callId" TEXT,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "lockedUntil" TIMESTAMP(3),
    "sentTo" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "log" JSONB NOT NULL DEFAULT '[]',
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CallDestination_organizationId_workspaceId_employeeId_idx" ON "CallDestination"("organizationId", "workspaceId", "employeeId");

-- CreateIndex
CREATE INDEX "CallDelivery_status_nextAttemptAt_idx" ON "CallDelivery"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "CallDelivery_destinationId_createdAt_idx" ON "CallDelivery"("destinationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CallDelivery_destinationId_callId_key" ON "CallDelivery"("destinationId", "callId");

-- CreateIndex
CREATE INDEX "Call_postCallClaimedAt_endedAt_idx" ON "Call"("postCallClaimedAt", "endedAt");

-- AddForeignKey
ALTER TABLE "CallDestination" ADD CONSTRAINT "CallDestination_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallDestination" ADD CONSTRAINT "CallDestination_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "AIEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallDelivery" ADD CONSTRAINT "CallDelivery_destinationId_fkey" FOREIGN KEY ("destinationId") REFERENCES "CallDestination"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Calls from before Phase B are not analyzed: mark them claimed so the post-call sweep never spends on the backlog.
UPDATE "Call" SET "postCallClaimedAt" = CURRENT_TIMESTAMP WHERE "endedAt" IS NOT NULL OR "status" IN ('COMPLETED', 'BUSY', 'NO_ANSWER', 'FAILED', 'CANCELED');
