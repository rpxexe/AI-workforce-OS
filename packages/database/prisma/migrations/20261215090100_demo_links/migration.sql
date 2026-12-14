-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "demoLinkId" TEXT;

-- CreateTable
CREATE TABLE "DemoLink" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "voice" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3),
    "maxConversationsPerDay" INTEGER NOT NULL DEFAULT 50,
    "maxCallMinutesPerDay" INTEGER NOT NULL DEFAULT 30,
    "revokedAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DemoLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DemoLink_token_key" ON "DemoLink"("token");

-- CreateIndex
CREATE INDEX "DemoLink_organizationId_workspaceId_employeeId_idx" ON "DemoLink"("organizationId", "workspaceId", "employeeId");

-- CreateIndex
CREATE INDEX "Conversation_demoLinkId_createdAt_idx" ON "Conversation"("demoLinkId", "createdAt");

-- AddForeignKey
ALTER TABLE "DemoLink" ADD CONSTRAINT "DemoLink_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "AIEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

