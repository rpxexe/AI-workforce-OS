-- CreateTable
CREATE TABLE "CallAlert" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "threshold" DOUBLE PRECISION NOT NULL,
    "windowMin" INTEGER NOT NULL,
    "channel" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "encryptedSecret" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "checkedAt" TIMESTAMP(3),
    "lastFiredAt" TIMESTAMP(3),
    "lastValue" DOUBLE PRECISION,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CallAlert_organizationId_workspaceId_idx" ON "CallAlert"("organizationId", "workspaceId");

-- CreateIndex
CREATE INDEX "CallAlert_enabled_checkedAt_idx" ON "CallAlert"("enabled", "checkedAt");

-- AddForeignKey
ALTER TABLE "CallAlert" ADD CONSTRAINT "CallAlert_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
