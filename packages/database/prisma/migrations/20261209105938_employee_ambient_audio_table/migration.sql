/*
  Warnings:

  - You are about to drop the column `ambientAudio` on the `AIEmployee` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "AIEmployee" DROP COLUMN "ambientAudio";

-- CreateTable
CREATE TABLE "EmployeeAmbientAudio" (
    "employeeId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "audio" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeAmbientAudio_pkey" PRIMARY KEY ("employeeId")
);

-- CreateIndex
CREATE INDEX "EmployeeAmbientAudio_organizationId_workspaceId_idx" ON "EmployeeAmbientAudio"("organizationId", "workspaceId");

-- AddForeignKey
ALTER TABLE "EmployeeAmbientAudio" ADD CONSTRAINT "EmployeeAmbientAudio_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "AIEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
