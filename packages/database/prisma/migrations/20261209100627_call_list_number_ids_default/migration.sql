-- Lists migrated without a saved number got NULL.
UPDATE "CallList" SET "phoneNumberIds" = ARRAY[]::TEXT[] WHERE "phoneNumberIds" IS NULL;

-- AlterTable
ALTER TABLE "CallList" ALTER COLUMN "phoneNumberIds" SET DEFAULT ARRAY[]::TEXT[],
ALTER COLUMN "phoneNumberIds" SET NOT NULL;
