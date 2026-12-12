-- AlterEnum
ALTER TYPE "CallParticipantRole" ADD VALUE 'SALESPERSON';

-- AlterTable
ALTER TABLE "PhoneNumber" ADD COLUMN     "bridgeAfterCall" TEXT NOT NULL DEFAULT 'summary',
ADD COLUMN     "bridgeFallback" TEXT NOT NULL DEFAULT 'ai',
ADD COLUMN     "routing" TEXT NOT NULL DEFAULT 'ai',
ADD COLUMN     "routingSecretSealed" TEXT,
ADD COLUMN     "routingUrl" TEXT;

-- AlterTable
ALTER TABLE "Call" ADD COLUMN     "metadata" JSONB,
ADD COLUMN     "mode" TEXT NOT NULL DEFAULT 'ai',
ADD COLUMN     "processedAt" TIMESTAMP(3),
ADD COLUMN     "routing" JSONB;

-- AlterTable
ALTER TABLE "CallRecording" ADD COLUMN     "channels" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "CallTransfer" ADD COLUMN     "salespersonId" TEXT;

