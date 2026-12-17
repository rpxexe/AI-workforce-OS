-- Existing admins become STAFF: an owner is named only on the server's command line (platform:make-owner).
CREATE TYPE "PlatformRole" AS ENUM ('OWNER', 'STAFF');

ALTER TABLE "PlatformAdmin" ADD COLUMN "role" "PlatformRole" NOT NULL DEFAULT 'STAFF',
ADD COLUMN "permissions" TEXT[] DEFAULT ARRAY['incidents']::TEXT[];

CREATE TABLE "PlatformProvider" (
    "type" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "encryptedCredentials" TEXT NOT NULL,
    "credentialHints" JSONB NOT NULL DEFAULT '{}',
    "configuration" JSONB NOT NULL DEFAULT '{}',
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformProvider_pkey" PRIMARY KEY ("type")
);

CREATE TABLE "PlatformSettings" (
    "id" TEXT NOT NULL DEFAULT 'app',
    "signupsOpen" BOOLEAN NOT NULL DEFAULT true,
    "aiPaused" BOOLEAN NOT NULL DEFAULT false,
    "prices" JSONB,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformSettings_pkey" PRIMARY KEY ("id")
);
