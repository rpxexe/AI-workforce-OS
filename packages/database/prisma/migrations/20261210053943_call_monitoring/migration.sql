-- AlterEnum
ALTER TYPE "CallParticipantRole" ADD VALUE 'AGENT';

-- CreateTable
CREATE TABLE "CallMonitorSession" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "tookOver" BOOLEAN NOT NULL DEFAULT false,
    "mode" TEXT,

    CONSTRAINT "CallMonitorSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CallMonitorSession_organizationId_workspaceId_callId_idx" ON "CallMonitorSession"("organizationId", "workspaceId", "callId");

-- AddForeignKey
ALTER TABLE "CallMonitorSession" ADD CONSTRAINT "CallMonitorSession_callId_fkey" FOREIGN KEY ("callId") REFERENCES "Call"("id") ON DELETE CASCADE ON UPDATE CASCADE;
