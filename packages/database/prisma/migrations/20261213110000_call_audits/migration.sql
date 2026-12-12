-- CreateTable
CREATE TABLE "CallAudit" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceUrl" TEXT,
    "audio" BYTEA,
    "mimeType" TEXT,
    "language" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "transcript" TEXT,
    "conversationId" TEXT,
    "evaluationId" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "CallAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CallAudit_organizationId_workspaceId_createdAt_idx" ON "CallAudit"("organizationId", "workspaceId", "createdAt");

-- AddForeignKey
ALTER TABLE "CallAudit" ADD CONSTRAINT "CallAudit_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
