-- AlterTable
ALTER TABLE "PhoneNumber" ADD COLUMN     "verifiedAt" TIMESTAMP(3),
ADD COLUMN     "verifyCodeSealed" TEXT,
ADD COLUMN     "verifyDay" TEXT,
ADD COLUMN     "verifyExpiresAt" TIMESTAMP(3),
ADD COLUMN     "verifyTries" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "verifyWindows" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "via" TEXT NOT NULL DEFAULT 'account';
