-- CreateTable
CREATE TABLE "VoiceClone" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'elevenlabs',
    "connectionId" TEXT,
    "providerVoiceId" TEXT NOT NULL,
    "consentText" TEXT NOT NULL,
    "consentBy" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VoiceClone_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VoiceClone_organizationId_workspaceId_idx" ON "VoiceClone"("organizationId", "workspaceId");
