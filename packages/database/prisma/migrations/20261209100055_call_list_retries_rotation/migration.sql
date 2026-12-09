-- AlterTable
ALTER TABLE "CallList" ADD COLUMN     "maxAttempts" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "phoneNumberIds" TEXT[],
ADD COLUMN     "retryAfterMinutes" INTEGER NOT NULL DEFAULT 60;

-- Keep each list's saved calling number.
UPDATE "CallList" SET "phoneNumberIds" = ARRAY["phoneNumberId"] WHERE "phoneNumberId" IS NOT NULL;

ALTER TABLE "CallList" DROP COLUMN "phoneNumberId";

-- AlterTable
ALTER TABLE "CallListEntry" ADD COLUMN     "reason" TEXT,
ADD COLUMN     "retryAt" TIMESTAMP(3);
