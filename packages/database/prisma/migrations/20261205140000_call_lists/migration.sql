-- AlterTable
ALTER TABLE "Call" ADD COLUMN "context" JSONB;

-- CreateTable
CREATE TABLE "CallList" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "phoneNumberId" TEXT,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "pauseReason" TEXT,
    "maxConcurrent" INTEGER NOT NULL DEFAULT 1,
    "skipCalledWithinDays" INTEGER DEFAULT 30,
    "defaultCountryCode" TEXT NOT NULL DEFAULT '+91',
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "CallList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallListEntry" (
    "id" TEXT NOT NULL,
    "callListId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "row" INTEGER NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT,
    "location" TEXT,
    "budget" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "skipReason" TEXT,
    "previousCallId" TEXT,
    "callId" TEXT,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "claimedAt" TIMESTAMP(3),
    "placedAt" TIMESTAMP(3),

    CONSTRAINT "CallListEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CallList_organizationId_workspaceId_createdAt_idx" ON "CallList"("organizationId", "workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "CallList_status_idx" ON "CallList"("status");

-- CreateIndex
CREATE UNIQUE INDEX "CallListEntry_callId_key" ON "CallListEntry"("callId");

-- CreateIndex
CREATE INDEX "CallListEntry_callListId_status_idx" ON "CallListEntry"("callListId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CallListEntry_callListId_row_key" ON "CallListEntry"("callListId", "row");

-- AddForeignKey
ALTER TABLE "CallList" ADD CONSTRAINT "CallList_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "AIEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallListEntry" ADD CONSTRAINT "CallListEntry_callListId_fkey" FOREIGN KEY ("callListId") REFERENCES "CallList"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallListEntry" ADD CONSTRAINT "CallListEntry_callId_fkey" FOREIGN KEY ("callId") REFERENCES "Call"("id") ON DELETE SET NULL ON UPDATE CASCADE;
