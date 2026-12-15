-- CreateTable
CREATE TABLE "WebSearchCache" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "queryHash" TEXT NOT NULL,
    "results" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebSearchCache_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WebSearchCache_organizationId_queryHash_key" ON "WebSearchCache"("organizationId", "queryHash");

-- AddForeignKey
ALTER TABLE "WebSearchCache" ADD CONSTRAINT "WebSearchCache_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
