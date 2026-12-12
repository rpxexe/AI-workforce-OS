-- CreateTable
CREATE TABLE "SavedCallView" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "filters" JSONB NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedCallView_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SavedCallView_organizationId_workspaceId_idx" ON "SavedCallView"("organizationId", "workspaceId");

-- AddForeignKey
ALTER TABLE "SavedCallView" ADD CONSTRAINT "SavedCallView_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
