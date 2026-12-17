-- Several saved accounts per type, one of them the default.
ALTER TABLE "PlatformProvider" DROP CONSTRAINT "PlatformProvider_pkey",
ADD COLUMN "id" TEXT,
ADD COLUMN "place" TEXT NOT NULL DEFAULT '',
ADD COLUMN "isDefault" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "preparing" BOOLEAN NOT NULL DEFAULT false;

-- Until now there was one language model and one speech provider of each kind.
UPDATE "PlatformProvider" SET "id" = gen_random_uuid()::text, "place" = "providerId";

ALTER TABLE "PlatformProvider" ALTER COLUMN "id" SET NOT NULL,
ADD CONSTRAINT "PlatformProvider_pkey" PRIMARY KEY ("id");

CREATE UNIQUE INDEX "PlatformProvider_type_place_key" ON "PlatformProvider"("type", "place");

-- A chunk can have vectors of two models while the platform changes from one to the other.
ALTER TABLE "Embedding" DROP CONSTRAINT "Embedding_pkey",
ADD CONSTRAINT "Embedding_pkey" PRIMARY KEY ("chunkId", "model");
