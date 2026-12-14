-- CreateTable
CREATE TABLE "WhatsAppSandboxCode" (
    "code" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppSandboxCode_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "WhatsAppSandboxSession" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppSandboxSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppSandboxSession_phone_key" ON "WhatsAppSandboxSession"("phone");

-- AddForeignKey
ALTER TABLE "WhatsAppSandboxCode" ADD CONSTRAINT "WhatsAppSandboxCode_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "AIEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppSandboxSession" ADD CONSTRAINT "WhatsAppSandboxSession_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "AIEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

