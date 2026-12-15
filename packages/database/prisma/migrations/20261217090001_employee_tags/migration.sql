-- AlterTable
ALTER TABLE "AIEmployee" ADD COLUMN     "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE INDEX "AIEmployee_tags_idx" ON "AIEmployee" USING GIN ("tags");
